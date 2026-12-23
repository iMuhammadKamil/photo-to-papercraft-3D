import { ImageResponse } from "next/og";

export const alt = "Kami 3D Papercraft Studio — turn photos into buildable paper art";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #faf8f5 0%, #f5f4f1 55%, #f0e4dc 100%)",
          color: "#171717",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 18,
            marginBottom: 28,
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 16,
              background: "#e25d3b",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#ffffff",
              fontSize: 34,
              fontWeight: 800,
            }}
          >
            折
          </div>
          <div style={{ fontSize: 30, fontWeight: 700, color: "#666666" }}>Kami Studio</div>
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 64,
            fontWeight: 800,
            textAlign: "center",
            maxWidth: 900,
            lineHeight: 1.15,
          }}
        >
          Turn any photo into a buildable papercraft sculpture
        </div>
        <div style={{ display: "flex", marginTop: 26, fontSize: 28, color: "#666666" }}>
          AI 3D models · exploded views · print-ready A4 sheets
        </div>
        <div style={{ display: "flex", gap: 14, marginTop: 34 }}>
          {["A", "B", "C", "D", "E"].map((letter, index) => (
            <div
              key={letter}
              style={{
                width: 54,
                height: 54,
                borderRadius: 12,
                background: ["#e25d3b", "#2b5b84", "#1a7f4e", "#b45309", "#6d4fa1"][index],
                color: "#ffffff",
                fontSize: 24,
                fontWeight: 800,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transform: `rotate(${(index % 2 === 0 ? -1 : 1) * (4 + index)}deg)`,
              }}
            >
              {letter}
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size }
  );
}
