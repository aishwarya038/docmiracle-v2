import { NextResponse } from "next/server";

// Vision-capable model on Groq. Check console.groq.com/docs/vision if this
// gets deprecated/renamed — Groq's model lineup changes fairly often.
const VISION_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct";

export async function POST(req) {
  try {
    const { image } = await req.json();

    if (!process.env.GROQ_API_KEY) {
      return NextResponse.json({ error: "Missing GROQ_API_KEY" }, { status: 500 });
    }
    if (!image) {
      return NextResponse.json({ error: "Missing image" }, { status: 400 });
    }

    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: VISION_MODEL,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  "Look only at this image. If it contains a photo, illustration, chart, diagram, logo, or any other meaningful visual content, describe ONLY what is literally visible, in 6-10 words, with no guessing or outside knowledge. If the image is blank or contains only plain text with no meaningful visual content, reply with exactly: NO_IMAGE",
              },
              { type: "image_url", image_url: { url: `data:image/png;base64,${image}` } },
            ],
          },
        ],
        temperature: 0.1,
        max_tokens: 60,
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error?.message || "Groq vision API error");
    }

    const description = data.choices?.[0]?.message?.content?.trim() || "NO_IMAGE";
    return NextResponse.json({ description });
  } catch (err) {
    console.error("Groq vision API error:", err);
    return NextResponse.json(
      { error: err.message || "Something went wrong" },
      { status: 500 }
    );
  }
}
