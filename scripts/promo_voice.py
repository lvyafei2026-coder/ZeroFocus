#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import argparse
import json
import os
import re
import subprocess
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
import torch


SAMPLE_RATE = 22050
GAP_SECONDS = 0.18


def load_models(model_dir):
    from transformers import AutoTokenizer

    original_from_pretrained = AutoTokenizer.from_pretrained

    def local_tokenizer(name, *args, **kwargs):
        if name == "tohoku-nlp/bert-base-japanese-v3":
            return None
        return original_from_pretrained(name, *args, **kwargs)

    AutoTokenizer.from_pretrained = local_tokenizer
    from melo.api import TTS
    from openvoice.api import ToneColorConverter

    models = Path(model_dir)
    tts = TTS(
        language="ZH",
        device="cpu",
        use_hf=False,
        config_path=str(models / "MeloTTS-Chinese" / "config.json"),
        ckpt_path=str(models / "MeloTTS-Chinese" / "checkpoint.pth"),
    )
    converter = ToneColorConverter(
        str(models / "OpenVoiceV2" / "converter" / "config.json"), device="cpu"
    )
    converter.load_ckpt(str(models / "OpenVoiceV2" / "converter" / "checkpoint.pth"))
    converter.watermark_model = None
    base_embedding = torch.load(
        str(models / "OpenVoiceV2" / "base_speakers" / "ses" / "zh.pth"),
        map_location="cpu",
        weights_only=False,
    )
    return tts, converter, base_embedding


def extract_voice(args):
    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    reference_wav = args.output + ".reference.wav"
    speech_path = args.output + ".speech.wav"
    try:
        subprocess.run(
            [
                args.ffmpeg,
                "-y",
                "-v",
                "error",
                "-i",
                args.reference,
                "-ac",
                "1",
                "-ar",
                str(SAMPLE_RATE),
                "-c:a",
                "pcm_s16le",
                reference_wav,
            ],
            check=True,
        )
        _, converter, _ = load_models(args.models)
        audio, sample_rate = librosa.load(reference_wav, sr=SAMPLE_RATE, mono=True)
        active_ranges = librosa.effects.split(
            audio, top_db=28, frame_length=2048, hop_length=512
        )
        if len(active_ranges) == 0:
            raise RuntimeError("参考音频中没有检测到清晰语音")
        speech = np.concatenate([audio[start:end] for start, end in active_ranges])
        sf.write(speech_path, speech, sample_rate, subtype="PCM_16")
        embedding = converter.extract_se(speech_path)
        torch.save(embedding, args.output)
        print("VOICE_FEATURES_READY")
    finally:
        for path in (reference_wav, speech_path):
            try:
                os.remove(path)
            except FileNotFoundError:
                pass


def split_sentences(text):
    return [part.strip() for part in re.split(r"(?<=[。！？!?；;])\s*", text) if part.strip()]


def srt_time(seconds):
    milliseconds = max(0, round(seconds * 1000))
    hours, remainder = divmod(milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    seconds, milliseconds = divmod(remainder, 1000)
    return f"{hours:02}:{minutes:02}:{seconds:02},{milliseconds:03}"


def synthesize(args):
    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    with open(args.script, encoding="utf-8-sig") as source:
        segments = json.load(source)
    if not segments:
        raise RuntimeError("没有可合成的旁白文案")

    tts, converter, _ = load_models(args.models)
    target_embedding = torch.load(args.embedding, map_location="cpu", weights_only=False)
    speaker_id = tts.hps.data.spk2id["ZH"]
    sample_rate = int(tts.hps.data.sampling_rate)
    output_audio = []
    cues = []
    scene_durations = {}
    cursor = 0

    for section_index, section in enumerate(segments, start=1):
        scene_id = str(section["sceneId"])
        for sentence_index, sentence in enumerate(split_sentences(section["text"]), start=1):
            print(f"SYNTHESIZE {section_index}.{sentence_index} {sentence}", flush=True)
            source_audio = np.asarray(
                tts.tts_to_file(
                    sentence, speaker_id, output_path=None, speed=1.0, quiet=True
                ),
                dtype=np.float32,
            ).reshape(-1)
            source_path = f"{args.output}.source.wav"
            converted_path = f"{args.output}.converted.wav"
            try:
                sf.write(source_path, source_audio, sample_rate, subtype="PCM_16")
                source_embedding = converter.extract_se(source_path)
                converter.convert(
                    audio_src_path=source_path,
                    src_se=source_embedding,
                    tgt_se=target_embedding,
                    output_path=converted_path,
                    tau=0.3,
                )
                converted_audio, converted_rate = sf.read(converted_path, dtype="float32")
            finally:
                for path in (source_path, converted_path):
                    try:
                        os.remove(path)
                    except FileNotFoundError:
                        pass
            if converted_audio.ndim == 2:
                converted_audio = np.mean(converted_audio, axis=1)
            if converted_rate != SAMPLE_RATE:
                converted_audio = librosa.resample(
                    converted_audio, orig_sr=converted_rate, target_sr=SAMPLE_RATE
                )
            converted_audio = np.asarray(converted_audio, dtype=np.float32)
            if converted_audio.size == 0:
                raise RuntimeError(f"语音转换失败：第 {section_index} 段没有音频")
            fade_samples = min(round(0.02 * SAMPLE_RATE), len(converted_audio) // 2)
            if fade_samples:
                converted_audio[:fade_samples] *= np.linspace(
                    0, 1, fade_samples, dtype=np.float32
                )
                converted_audio[-fade_samples:] *= np.linspace(
                    1, 0, fade_samples, dtype=np.float32
                )

            start = cursor / SAMPLE_RATE
            end = start + len(converted_audio) / SAMPLE_RATE
            cues.append(
                f"{len(cues) + 1}\n{srt_time(start)} --> {srt_time(end)}\n{sentence}"
            )
            output_audio.append(converted_audio)
            silence_samples = round(GAP_SECONDS * SAMPLE_RATE)
            output_audio.append(np.zeros(silence_samples, dtype=np.float32))
            cursor += len(converted_audio) + silence_samples
            scene_durations[scene_id] = scene_durations.get(scene_id, 0) + (
                len(converted_audio) + silence_samples
            ) / SAMPLE_RATE

    voice = np.concatenate(output_audio)
    peak = float(np.max(np.abs(voice)))
    if peak > 0.98:
        voice *= 0.98 / peak
    sf.write(args.output, voice, SAMPLE_RATE, subtype="PCM_16")
    with open(args.srt, "w", encoding="utf-8-sig", newline="\r\n") as target:
        target.write("\n\n".join(cues) + "\n")
    with open(args.report, "w", encoding="utf-8") as report:
        json.dump(
            {
                "duration": len(voice) / SAMPLE_RATE,
                "sceneDurations": scene_durations,
                "subtitleCount": len(cues),
            },
            report,
            ensure_ascii=False,
            indent=2,
        )
    print(f"VOICEOVER_READY {len(cues)} {len(voice) / SAMPLE_RATE:.2f}", flush=True)


def main():
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(dest="command", required=True)
    extract = subparsers.add_parser("extract")
    extract.add_argument("--models", required=True)
    extract.add_argument("--reference", required=True)
    extract.add_argument("--output", required=True)
    extract.add_argument("--ffmpeg", required=True)
    extract.set_defaults(func=extract_voice)

    voice = subparsers.add_parser("synthesize")
    voice.add_argument("--models", required=True)
    voice.add_argument("--embedding", required=True)
    voice.add_argument("--script", required=True)
    voice.add_argument("--output", required=True)
    voice.add_argument("--srt", required=True)
    voice.add_argument("--report", required=True)
    voice.set_defaults(func=synthesize)
    args = parser.parse_args()
    os.environ.setdefault("NLTK_DATA", str(Path(args.models) / "nltk_data"))
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    args.func(args)


if __name__ == "__main__":
    main()
