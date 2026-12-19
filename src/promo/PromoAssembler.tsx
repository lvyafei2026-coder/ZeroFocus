import React from "react";
import { AbsoluteFill, Img, Sequence, Video } from "remotion";

export type PromoScene = {
  id: string;
  kind: "cover" | "video" | "image" | "outro";
  src?: string;
  label: string;
  detail?: string;
  durationInFrames: number;
};

export type PromoAssemblerProps = {
  title: string;
  description: string;
  productUrl: string;
  width: number;
  height: number;
  scenes: PromoScene[];
};

const FONT =
  '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

const PromoSceneView: React.FC<{
  scene: PromoScene;
  title: string;
  description: string;
  productUrl: string;
  vertical: boolean;
}> = ({ scene, title, description, productUrl, vertical }) => {

  if (scene.kind === "cover" || scene.kind === "outro") {
    return (
      <AbsoluteFill
        style={{
          justifyContent: "center",
          alignItems: "center",
          padding: 72,
          textAlign: "center",
          color: "#f8fafc",
          fontFamily: FONT,
          background:
            "radial-gradient(ellipse at 18% 12%, #5146b866, transparent 48%), radial-gradient(ellipse at 86% 88%, #0e749066, transparent 48%), #080d1b",
        }}
      >
        <div
          style={{
            width: 76,
            height: 76,
            borderRadius: 24,
            display: "grid",
            placeItems: "center",
            background: "linear-gradient(135deg,#6366f1,#22d3ee)",
            fontSize: 36,
            fontWeight: 800,
            boxShadow: "0 16px 70px #6366f155",
          }}
        >
          P
        </div>
        <div
          style={{
            marginTop: 40,
            fontSize: vertical ? 64 : 72,
            fontWeight: 800,
            lineHeight: 1.18,
            overflowWrap: "anywhere",
          }}
        >
          {scene.kind === "cover" ? title : "了解更多"}
        </div>
        <div
          style={{
            maxWidth: "100%",
            marginTop: 28,
            color: "#cbd5e1",
            fontSize: 30,
            lineHeight: 1.55,
          }}
        >
          {scene.kind === "cover"
            ? scene.detail || description
            : `${title} · ${scene.detail || "产品介绍"}`}
        </div>
        {scene.kind === "outro" && (
          <div
            style={{
              position: "absolute",
              left: 52,
              right: 52,
              bottom: 86,
              color: "#67e8f9",
              fontSize: 22,
              overflowWrap: "anywhere",
            }}
          >
            {productUrl}
          </div>
        )}
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        background:
          "radial-gradient(ellipse at 50% 20%, #26314b, #080b12 72%)",
        color: "#f8fafc",
        fontFamily: FONT,
      }}
    >
      {scene.src &&
        (scene.kind === "video" ? (
          <Video
            src={scene.src}
            muted
            loop
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
            }}
          />
        ) : (
          <Img
            src={scene.src}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
            }}
          />
        ))}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          padding: vertical ? "84px 40px 42px" : "90px 70px 48px",
          background:
            "linear-gradient(transparent, rgba(4,8,18,.96) 34%, rgba(4,8,18,.98))",
        }}
      >
        <div
          style={{
            marginBottom: 13,
            color: "#67e8f9",
            fontSize: 19,
            fontWeight: 700,
            letterSpacing: 3,
          }}
        >
          {scene.kind === "video" ? "产品演示" : "产品亮点"}
        </div>
        <div
          style={{
            fontSize: vertical ? 42 : 50,
            fontWeight: 800,
            lineHeight: 1.3,
            overflowWrap: "anywhere",
          }}
        >
          {scene.label}
        </div>
        {scene.detail && (
          <div
            style={{
              marginTop: 12,
              color: "#cbd5e1",
              fontSize: vertical ? 25 : 28,
              lineHeight: 1.45,
              overflowWrap: "anywhere",
            }}
          >
            {scene.detail}
          </div>
        )}
      </div>
      <div
        style={{
          position: "absolute",
          top: 28,
          left: 28,
          padding: "8px 13px",
          border: "1px solid #ffffff44",
          borderRadius: 999,
          background: "#080d1bba",
          fontSize: 17,
          color: "#e2e8f0",
          maxWidth: "80%",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {title}
      </div>
    </AbsoluteFill>
  );
};

export const PromoAssembler: React.FC<PromoAssemblerProps> = (props) => {
  let from = 0;
  return (
    <AbsoluteFill style={{ backgroundColor: "#080d1b", overflow: "hidden" }}>
      {props.scenes.map((scene) => {
        const start = from;
        from += scene.durationInFrames;
        return (
          <Sequence
            key={scene.id}
            from={start}
            durationInFrames={scene.durationInFrames}
            name={scene.label}
          >
            <PromoSceneView
              scene={scene}
              title={props.title}
              description={props.description}
              productUrl={props.productUrl}
              vertical={props.height > props.width}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
