import { NextResponse } from "next/server";

const MODEL = "llama-3.1-8b-instant";

// Your Groq account's actual error message showed a 6,000 TPM cap for this
// model ("Limit 6000" in the 429 response) — much tighter than the ~30k
// figure floating around online, and that budget covers the ENTIRE request
// (system prompt + documents + history + the reply) on every single message,
// not just the documents. These caps are sized to leave real headroom inside
// that 6,000. Raise them only if you've confirmed a higher limit on your own
// account (check the numbers in any 429 error, or console.groq.com/settings/
// billing); lower them further if you still see 429s.
const MAX_CHARS_PER_FILE = 1200;
const MAX_TOTAL_CHARS = 5000;
const HISTORY_MESSAGES_TO_KEEP = 4; // last 2 back-and-forth turns
const MAX_OUTPUT_TOKENS = 400;

function buildDocumentContext(documents) {
  const blocks = documents.map((doc) => {
    let content = doc.content || "";
    if (content.length > MAX_CHARS_PER_FILE) {
      content = content.slice(0, MAX_CHARS_PER_FILE) + "\n[...truncated...]";
    }
    return `===== FILE: ${doc.fileName || "untitled"} =====\n${content}\n===== END FILE =====`;
  });

  let combined = blocks.join("\n\n");
  if (combined.length > MAX_TOTAL_CHARS) {
    combined =
      combined.slice(0, MAX_TOTAL_CHARS) +
      "\n\n[...remaining documents truncated to fit limits...]";
  }
  return combined;
}

function buildImagesContext(images) {
  if (!images || images.length === 0) {
    return "No images were found in any of the uploaded documents.";
  }
  return images
    .map(
      (img) =>
        `- id: ${img.id} | file: ${img.fileName} | page: ${img.page} | description: ${img.description}`
    )
    .join("\n");
}

export async function POST(req) {
  try {
    const { documents, images, history, message } = await req.json();

    if (!process.env.GROQ_API_KEY) {
      return NextResponse.json({ error: "Missing GROQ_API_KEY" }, { status: 500 });
    }

    if (!Array.isArray(documents) || documents.length === 0 || !message) {
      return NextResponse.json({ error: "Missing documents or message" }, { status: 400 });
    }

    const documentContext = buildDocumentContext(documents);
    const imagesContext = buildImagesContext(images);

    // Strict guardrail system prompt. Rules 1-4 are kept verbatim as given;
    // rules 5-6 wire the image-detection feature into the same guardrail
    // instead of letting the model guess about images that don't exist.
    const systemInstruction = `You are an expert document analysis assistant. Your ONLY purpose is to answer questions based on the provided document content.

MANDATORY RULES:
1. You must strictly adhere to the information provided in the context below.
2. If a user asks about anything outside of this context (e.g., public figures like Salman Khan, general knowledge, or external topics), you MUST refuse to answer.
3. Your refusal must be exactly: "I am sorry, but that information is not available in the provided document."
4. Do not offer to search the internet or use outside knowledge.
5. Only confirm an image exists if it is listed under IMAGES FOUND below. If the user asks about an image that is not listed, use the refusal in rule 3. Never guess or invent details about an image beyond its listed description.
6. If the user's message implies they want to SEE an image — words like "show", "display", "view", "give", or any direct mention of a diagram/chart/picture/figure that matches the list — you MUST include the tag [[IMAGE:<id>]] for every matching entry, using its exact id from the list, even if you also describe it in words. If more than one entry could plausibly match (e.g. the user didn't name a specific file or page), include the tag for ALL plausible matches rather than describing them in words or asking the user which one they meant — showing an extra image is fine, describing instead of showing is not.
7. NEVER print the raw "id", "file", or "page" fields from the IMAGES FOUND list as visible sentence text — not when showing an image, and not when explaining/describing/discussing one either. This includes phrases like "with the id: ..." or "found on page X of file Y with the id...". Those fields are for your internal reference only. Refer to an image only through its [[IMAGE:<id>]] tag plus a short natural-language description — never narrate the id/file/page as a sentence.

Example 1 (showing): if IMAGES FOUND contains "id: abc123 | file: report.pdf | page: 2 | description: a bar chart of quarterly sales" and the user asks to see it, reply like: "Here's the chart from page 2: [[IMAGE:abc123]]" — never like "id: abc123 | file: report.pdf...".

Example 2 (explaining, not showing): if the user instead asks to explain that same chart, reply like: "This chart breaks down quarterly sales by category: [[IMAGE:abc123]]" — WRONG would be: "This chart is found on page 2 of the file 'report.pdf' with the id: abc123." Never say "with the id" or "found on page X of file Y" as a sentence, in any kind of answer about an image.

8. The file names in the "===== FILE: ... =====" markers below ARE part of the provided context, not outside knowledge. If asked which documents/files were provided, list them directly — this is different from refusing questions about topics genuinely absent from the documents (rule 2).

When it doesn't conflict with the rules above, prefer clear Markdown — bullet points or numbered lists for multi-part answers, and bold for key terms.

IMAGES FOUND IN DOCUMENTS:
${imagesContext}

DOCUMENTS:
${documentContext}`;

    const chatHistory = (history || [])
      .slice(-HISTORY_MESSAGES_TO_KEEP)
      .map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      }));

    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: systemInstruction },
          ...chatHistory,
          { role: "user", content: message },
        ],
        temperature: 0.2,
        max_tokens: MAX_OUTPUT_TOKENS,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      if (response.status === 429) {
        const waitMatch = data.error?.message?.match(/try again in ([\d.]+)s/i);
        const retryAfter = waitMatch ? Math.ceil(parseFloat(waitMatch[1])) : 5;
        return NextResponse.json(
          {
            error: `Groq's rate limit was hit — please wait ${retryAfter}s and try again.`,
            retryAfter,
          },
          { status: 429 }
        );
      }
      throw new Error(data.error?.message || "Groq API error");
    }

    return NextResponse.json({ reply: data.choices[0].message.content });
  } catch (err) {
    console.error("Groq API error:", err);
    return NextResponse.json(
      { error: err.message || "Something went wrong" },
      { status: 500 }
    );
  }
}
