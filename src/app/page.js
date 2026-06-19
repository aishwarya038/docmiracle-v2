"use client";

import { useState, useRef, useEffect } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { FileText, Upload, Send, X, Bot, User, Image as ImageIcon, Volume2, Pause, Copy, Check, Download, Sun, Moon } from "lucide-react";
import { cn } from "@/lib/utils";

const MAX_CHARS_PER_FILE = 60000;
const MAX_PAGES_TO_SCAN_FOR_IMAGES = 8;
const MAX_FILE_SIZE_MB = 15;
const MAX_DOCUMENTS = 5; // keeps every uploaded file's content fully reachable within the chat token budget, instead of silently truncating extras
const MIN_TEXT_CHARS_PER_PDF_PAGE = 10; // below this, a PDF page is likely scanned/image-only with no real text layer

// react-markdown blocks "data:" URLs by default (security). We only want to
// allow that for <img> tags (so extracted PDF images can render), and keep
// the strict default behavior for links/<a> to avoid opening an XSS hole.
function urlTransform(url, key, node) {
  if (node?.tagName === "img" && url.startsWith("data:image/")) {
    return url;
  }
  return defaultUrlTransform(url);
}

export default function Home() {
  const [docs, setDocs] = useState([]); // [{ id, fileName, content, size, words, truncated, images: [{id, page, base64, description}] }]
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parsingStatus, setParsingStatus] = useState("");
  const [error, setError] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [speakingIndex, setSpeakingIndex] = useState(null);
  const [copiedIndex, setCopiedIndex] = useState(null);
  const [darkMode, setDarkMode] = useState(false);
  const [apiKeyMissing, setApiKeyMissing] = useState(false);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((data) => setApiKeyMissing(!data.ok))
      .catch(() => setApiKeyMissing(false)); // don't block the UI if the check itself fails
  }, []);

  useEffect(() => {
    const saved = typeof window !== "undefined" && localStorage.getItem("docmiracle-dark-mode");
    if (saved === "true") setDarkMode(true);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("docmiracle-dark-mode", String(darkMode));
    }
  }, [darkMode]);

  const fileInputRef = useRef(null);
  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  // Stop any ongoing speech playback and reset speaking state
  function stopSpeech() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingIndex(null);
  }

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  // If messages are cleared (new chat), ensure any playing audio is stopped
  useEffect(() => {
    if (messages.length === 0) {
      stopSpeech();
    }
  }, [messages]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height =
        Math.min(textareaRef.current.scrollHeight, 140) + "px";
    }
  }, [input]);

  async function handleFiles(fileList) {
    setError(null);
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const remainingSlots = MAX_DOCUMENTS - docs.length;
    if (remainingSlots <= 0) {
      setError(`You've reached the ${MAX_DOCUMENTS}-document limit. Remove a document before adding another.`);
      return;
    }

    let filesToProcess = files;
    if (files.length > remainingSlots) {
      filesToProcess = files.slice(0, remainingSlots);
      setError(
        `Only ${remainingSlots} more document${remainingSlots > 1 ? "s" : ""} can be added (${MAX_DOCUMENTS}-document limit). The first ${remainingSlots} file${remainingSlots > 1 ? "s were" : " was"} added; the rest were skipped.`
      );
    }

    setParsing(true);
    try {
      for (const file of filesToProcess) {
        const isPdf =
          file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
        const isText = /\.(txt|md|csv|json)$/i.test(file.name);

        if (!isPdf && !isText) {
          setError(`Skipped "${file.name}" — unsupported type. Use PDF, TXT, MD, CSV, or JSON.`);
          continue;
        }

        if (file.size === 0) {
          setError(`Skipped "${file.name}" — the file is empty (0 KB).`);
          continue;
        }

        const sizeMB = file.size / (1024 * 1024);
        if (sizeMB > MAX_FILE_SIZE_MB) {
          setError(
            `Skipped "${file.name}" — file is ${sizeMB.toFixed(1)} MB, which is over the ${MAX_FILE_SIZE_MB} MB limit. Large files can freeze the browser while parsing.`
          );
          continue;
        }

        setParsingStatus(`Reading ${file.name}…`);

        let text = "";
        let images = [];
        let lowTextWarning = false;

        try {
          if (isPdf) {
            const { text: pdfText, pageImages, pageCount } = await readPdf(file);
            text = pdfText;

            // A scanned/image-only PDF (no real text layer) will have very
            // little extracted text relative to its page count — flag it
            // honestly instead of silently sending near-empty content.
            if (pageCount > 0 && text.trim().length < pageCount * MIN_TEXT_CHARS_PER_PDF_PAGE) {
              lowTextWarning = true;
            }

            if (pageImages.length) {
              setParsingStatus(`Scanning ${file.name} for images…`);
              images = await identifyImages(pageImages);
            }
          } else {
            text = await file.text();
          }
        } catch (fileErr) {
          setError(`Couldn't read "${file.name}" — it may be corrupted or password-protected.`);
          continue;
        }

        if (!isPdf && text.trim().length === 0) {
          setError(`Skipped "${file.name}" — the file has no readable content.`);
          continue;
        }

        const truncated = text.length > MAX_CHARS_PER_FILE;
        const finalText = truncated
          ? text.slice(0, MAX_CHARS_PER_FILE) + "\n\n[Document truncated to fit context limit]"
          : text;

        const newDoc = {
          id: crypto.randomUUID(),
          fileName: file.name,
          content: finalText,
          size: (file.size / 1024).toFixed(1) + " KB",
          words: finalText.split(/\s+/).filter(Boolean).length.toLocaleString(),
          truncated,
          images,
          lowTextWarning,
        };

        setDocs((prev) => [...prev, newDoc]);

        if (lowTextWarning) {
          setError(
            `"${file.name}" has very little extractable text — it may be a scanned or image-only PDF. Answers about it may be limited.`
          );
        }
      }
      setMessages([]);
    } catch (err) {
      console.error(err);
      setError("Failed to read file: " + err.message);
    } finally {
      setParsing(false);
      setParsingStatus("");
    }
  }

  async function readPdf(file) {
    const pdfjsLib = await import("pdfjs-dist");
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url
    ).toString();

    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

    const pages = [];
    const pageImages = [];

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map((item) => item.str).join(" ");
      pages.push(`--- Page ${i} ---\n${text}`);

      // Render a bounded number of pages to a canvas image so a vision model
      // can tell us what's actually depicted there. Capped to avoid huge
      // PDFs spamming dozens of vision API calls.
      if (i <= MAX_PAGES_TO_SCAN_FOR_IMAGES) {
        const viewport = page.getViewport({ scale: 1.2 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext("2d");
        await page.render({ canvasContext: ctx, viewport }).promise;
        pageImages.push({
          page: i,
          base64: canvas.toDataURL("image/png").split(",")[1],
        });
      }
    }

    return { text: pages.join("\n\n"), pageImages, pageCount: pdf.numPages };
  }

  async function identifyImages(pageImages) {
    const BATCH_SIZE = 3; // a few at a time, not all pages simultaneously
    const results = [];
    for (let i = 0; i < pageImages.length; i += BATCH_SIZE) {
      const batch = pageImages.slice(i, i + BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(async ({ page, base64 }) => {
          try {
            const res = await fetch("/api/identify-image", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ image: base64 }),
            });
            const data = await res.json();
            if (!res.ok || !data.description || data.description === "NO_IMAGE") {
              return null;
            }
            return { id: crypto.randomUUID(), page, base64, description: data.description };
          } catch {
            return null;
          }
        })
      );
      results.push(...batchResults);
    }
    return results.filter(Boolean);
  }

  function removeDoc(id) {
    setDocs((prev) => prev.filter((d) => d.id !== id));
    setMessages([]);
    setError(null);
  }

  function resolveImageMarkers(content, allImages) {
    return content.replace(/\[\[IMAGE:([\w-]+)\]\]/g, (match, id) => {
      const img = allImages.find((i) => i.id === id);
      if (!img) return "";
      return `\n\n![${img.description}](data:image/png;base64,${img.base64})\n\n`;
    });
  }

  // Read a reply aloud using the browser's built-in Web Speech API — free,
  // local, no network call, doesn't touch the Groq rate limit at all.
  function toggleSpeak(rawContent, index) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setError("Your browser doesn't support text-to-speech.");
      return;
    }

    // Already reading this message -> stop it. We deliberately don't offer
    // pause/resume: speechSynthesis.pause() is unreliable across browsers
    // (Chrome in particular can leave .speaking stuck true forever, or just
    // keep talking right through a pause() call), so "click again to stop"
    // is the only behavior we can promise will actually work every time.
    if (speakingIndex === index) {
      stopSpeech();
      return;
    }

    // A different message (or nothing) was playing -> stop that and start fresh
    stopSpeech();

    const resolved = resolveImageMarkers(rawContent, docs.flatMap((d) => d.images));
    const speakable = resolved
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => (alt ? `Image: ${alt}. ` : ""))
      .replace(/\[\[IMAGE:[\w-]+\]\]/g, "")
      .replace(/[#*_`>]/g, "")
      .trim();

    if (!speakable) return;

    const utterance = new SpeechSynthesisUtterance(speakable);
    utterance.onend = () => setSpeakingIndex(null);
    utterance.onerror = () => setSpeakingIndex(null);
    setSpeakingIndex(index);
    window.speechSynthesis.speak(utterance);
  }

  function toPlainText(rawContent) {
    const resolved = resolveImageMarkers(rawContent, docs.flatMap((d) => d.images));
    return resolved
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => (alt ? `[Image: ${alt}]` : ""))
      .replace(/\[\[IMAGE:[\w-]+\]\]/g, "")
      .replace(/[#*_`>]/g, "")
      .trim();
  }

  async function copyAnswer(rawContent, index) {
    try {
      await navigator.clipboard.writeText(toPlainText(rawContent));
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex((prev) => (prev === index ? null : prev)), 1500);
    } catch {
      setError("Couldn't copy to clipboard.");
    }
  }

  function downloadChat() {
    if (messages.length === 0) return;
    const lines = messages.map((m) =>
      m.role === "user" ? `You: ${m.content}` : `DocMiracle: ${toPlainText(m.content)}`
    );
    const blob = new Blob([lines.join("\n\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `docmiracle-chat-${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function sendMessage() {
    const text = input.trim();
    if (!text || loading || docs.length === 0) return;

    setError(null);
    setInput("");
    const newMessages = [...messages, { role: "user", content: text }];
    setMessages(newMessages);
    setLoading(true);

    try {
      const payload = {
        documents: docs.map((d) => ({ fileName: d.fileName, content: d.content })),
        images: docs.flatMap((d) =>
          d.images.map((img) => ({
            id: img.id,
            fileName: d.fileName,
            page: img.page,
            description: img.description,
          }))
        ),
        history: newMessages.slice(0, -1),
        message: text,
      };

      const postChat = () =>
        fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

      let res, data;
      const MAX_ATTEMPTS = 3;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        res = await postChat();
        data = await res.json();

        if (res.ok || res.status !== 429 || !data.retryAfter || attempt === MAX_ATTEMPTS) {
          break;
        }
        setError(`Rate limited — retrying automatically in ${data.retryAfter}s… (attempt ${attempt}/${MAX_ATTEMPTS})`);
        await new Promise((r) => setTimeout(r, (data.retryAfter + 1) * 1000));
      }

      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      // Keep the raw [[IMAGE:id]] tag in state/history — NOT the resolved
      // base64 image. Resolving happens only at render time below, so the
      // huge image data never gets sent back to the API as history.
      setError(null);
      setMessages((prev) => [...prev, { role: "assistant", content: data.reply }]);
    } catch (err) {
      console.error(err);
      setError("API error: " + err.message);
      setMessages((prev) => prev.slice(0, -1));
    } finally {
      setLoading(false);
    }
  }

  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  function useStarter(text) {
    if (docs.length === 0) return;
    setInput(text);
    setTimeout(() => sendMessage(), 0);
  }

  const starters = [
    "Summarize each document in 3 bullet points",
    "What are the main topics covered?",
    "What are the key takeaways?",
    "Is there an image of [something] in any document?",
  ];

  const hasDocs = docs.length > 0;
  const totalImages = docs.reduce((sum, d) => sum + d.images.length, 0);

  return (
    <div className={cn("grid h-screen grid-cols-1 md:grid-cols-[300px_1fr] overflow-hidden bg-white dark:bg-[#161320]", darkMode && "dark")}>
      {apiKeyMissing && (
        <div className="col-span-1 md:col-span-2 flex items-center justify-center gap-2 bg-red-100 px-4 py-2 text-center font-mono text-xs text-red-900 dark:bg-red-950/60 dark:text-red-200">
          ⚠ GROQ_API_KEY is missing or not set in .env.local — questions will fail until it's added and the server is restarted.
        </div>
      )}
      <aside className="flex flex-col overflow-hidden border-b md:border-b-0 md:border-r border-blue-200 bg-blue-200 dark:border-indigo-900 dark:bg-[#1c1830]">
        <div className="border-b border-[var(--border)] p-5">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-purple-900">
                <FileText className="h-4 w-4 text-white" />
              </div>
              <span className="text-lg font-semibold tracking-tight text-black dark:text-slate-100">DocMiracle</span>
            </div>
            <button
              onClick={() => setDarkMode((d) => !d)}
              title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
              className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-purple-100 text-purple-700 transition-colors hover:bg-purple-200 dark:bg-purple-900/60 dark:text-purple-200 dark:hover:bg-purple-800"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
          <div className="mt-1 pl-[42px] font-mono text-[11px] text-black dark:text-slate-400">
            v1.1 · powered by Groq
          </div>
        </div>

        <div className="p-5">
          <label
            onDragOver={(e) => {
              if (docs.length >= MAX_DOCUMENTS) return;
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (docs.length >= MAX_DOCUMENTS) return;
              if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
            }}
            className={cn(
              "relative block rounded-2xl border-2 border-dashed border-blue-300 bg-blue-50 p-7 text-center transition-all dark:border-indigo-700 dark:bg-indigo-950/40",
              docs.length >= MAX_DOCUMENTS
                ? "cursor-not-allowed opacity-60"
                : "cursor-pointer hover:bg-blue-100 dark:hover:bg-indigo-900/40",
              dragOver && docs.length < MAX_DOCUMENTS && "border-blue-500 bg-blue-200 dark:border-indigo-400 dark:bg-indigo-900/60"
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.txt,.md,.csv,.json"
              disabled={docs.length >= MAX_DOCUMENTS}
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            {parsing ? (
              <div className="flex flex-col items-center gap-3 py-2">
                <div className="h-1 w-28 overflow-hidden rounded-full bg-[var(--border)]">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-[var(--accent)]" />
                </div>
                <div className="font-mono text-[11px] text-[var(--accent)]">
                  {parsingStatus || "Reading document…"}
                </div>
              </div>
            ) : docs.length >= MAX_DOCUMENTS ? (
              <>
                <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-[10px] bg-red-50 dark:bg-red-950/40">
                  <Upload className="h-5 w-5 text-[var(--accent)]" />
                </div>
                <div className="mb-1 text-[13px] font-medium text-black dark:text-slate-100">
                  {MAX_DOCUMENTS}-document limit reached
                </div>
                <div className="font-mono text-[11px] text-black dark:text-slate-400">
                  Remove one to add another
                </div>
              </>
            ) : (
              <>
                <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-[10px] bg-red-50 dark:bg-red-950/40">
                  <Upload className="h-5 w-5 text-[var(--accent)]" />
                </div>
                <div className="mb-1 text-[13px] font-medium text-black dark:text-slate-100">
                  Upload one or more documents
                </div>
                <div className="font-mono text-[11px] text-black dark:text-slate-400">
                  PDF · TXT · MD · CSV · JSON · up to {MAX_DOCUMENTS} at once
                </div>
              </>
            )}
          </label>
        </div>

        {hasDocs && (
          <div className="mx-5 mb-2 font-mono text-[11px] text-black dark:text-slate-400">
            {docs.length} / {MAX_DOCUMENTS} documents
          </div>
        )}
        {hasDocs && (
          <div className="mx-5 mb-5 flex flex-col gap-2.5 overflow-y-auto">
            {docs.map((doc) => (
              <div
                key={doc.id}
                className="flex items-start gap-2.5 rounded-[10px] border border-purple-200 bg-purple-100 p-3.5 dark:border-purple-800 dark:bg-purple-900/30"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-lg !bg-purple-200 dark:!bg-purple-800">
                  <FileText className="h-5 w-5 !text-black dark:!text-purple-100" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-black dark:text-slate-100">
                    {doc.fileName}
                  </div>
                  <div className="font-mono text-[11px] text-black dark:text-slate-400">
                    {doc.size} · {doc.words} words
                    {doc.truncated ? " (truncated)" : ""}
                  </div>
                  {doc.images.length > 0 && (
                    <div className="mt-1 flex items-center gap-1 font-mono text-[11px] text-black dark:text-slate-400">
                      <ImageIcon className="h-3 w-3" />
                      {doc.images.length} image{doc.images.length > 1 ? "s" : ""} found
                    </div>
                  )}
                  <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-black dark:text-slate-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-blue-900 dark:bg-indigo-300" />
                    ready to query
                  </div>
                </div>
                <button
                  onClick={() => removeDoc(doc.id)}
                  title="Remove document"
                  className="flex-shrink-0 text-black transition-colors hover:text-red-500 dark:text-slate-300 dark:hover:text-red-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-auto hidden p-5 md:block">
          <div className="mb-2.5 font-mono text-[10px] uppercase tracking-wider text-black font-bold dark:text-slate-400">
            Tips
          </div>
          {[
            "Ask for summaries, key points, or specific details",
            'Try "What is this about?" or "Which file mentions X?"',
            "Compare sections or find contradictions across files",
            "Ask if a specific image appears in a PDF, or to show it",
          ].map((tip) => (
            <div key={tip} className="mb-2 flex items-start gap-2 text-xs leading-relaxed text-black dark:text-slate-300">
              <span className="mt-1.5 h-1 w-1 flex-shrink-0 rounded-full bg-blue-900 dark:bg-indigo-300" />
              {tip}
            </div>
          ))}
        </div>
      </aside>

      <main className="flex flex-col overflow-hidden">
        <div className="flex flex-shrink-0 items-center justify-between border-b border-[var(--border)] px-7 py-4">
          <div>
            <div className="text-[15px] font-medium text-black dark:text-slate-100">
              {!hasDocs
                ? "No documents loaded"
                : docs.length === 1
                ? docs[0].fileName
                : `${docs.length} documents loaded`}
            </div>
            <div className="font-mono text-xs text-black dark:text-slate-400">
              {hasDocs
                ? `Ready — ask anything about ${docs.length === 1 ? "this document" : "these documents"}${
                    totalImages > 0 ? ` (${totalImages} image${totalImages > 1 ? "s" : ""} indexed)` : ""
                  }`
                : "Upload a document to begin"}
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => { stopSpeech(); setMessages([]); setError(null); }}
              disabled={messages.length === 0}
              title="Clear chat"
              className="rounded-full border border-purple-200 bg-purple-50 px-3 py-1 text-[11px] font-mono text-purple-700 transition-colors hover:bg-purple-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-purple-800 dark:bg-purple-900/30 dark:text-purple-200 dark:hover:bg-purple-900/60"
            >
              New chat
            </button>
            <button
              onClick={downloadChat}
              disabled={messages.length === 0}
              title="Download chat as text file"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-purple-100 text-purple-700 transition-colors hover:bg-purple-200 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-purple-900/60 dark:text-purple-200 dark:hover:bg-purple-800"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <div className="rounded-full border border-purple-300 bg-purple-200 px-3 py-1 text-[11px] font-mono text-black dark:border-purple-700 dark:bg-purple-900 dark:text-purple-100">
              llama-3.1-8b-instant
            </div>
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-7 py-6">
          {messages.length === 0 && (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 px-10 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-purple-200 bg-purple-50 dark:border-purple-800 dark:bg-purple-900/30">
                <Bot className="h-7 w-7 text-purple-900 dark:text-purple-200" />
              </div>
              <div className="text-base font-medium text-black dark:text-slate-100">Ask anything about your documents</div>
              <div className="max-w-xs text-[13px] leading-relaxed text-black dark:text-slate-300">
                Upload one or more PDFs or text files on the left, then ask questions in plain English.
              </div>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                {starters.map((s) => (
                  <button
                    key={s}
                    onClick={() => useStarter(s)}
                    disabled={!hasDocs}
                    className="rounded-full border border-purple-200 bg-purple-50 px-3.5 py-1.5 text-xs text-black transition-colors hover:border-purple-400 hover:bg-purple-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-purple-800 dark:bg-purple-900/30 dark:text-slate-200 dark:hover:border-purple-500 dark:hover:bg-purple-900/60"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <div
              key={i}
              className={cn(
                "flex max-w-3xl gap-3",
                m.role === "user" ? "ml-auto flex-row-reverse self-end" : "self-start"
              )}
            >
              <div
                className={cn(
                  "flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg",
                  m.role === "user"
                    ? "bg-blue-100 text-blue-900 dark:bg-indigo-900 dark:text-indigo-200"
                    : "bg-purple-100 text-purple-900 dark:bg-purple-900 dark:text-purple-200"
                )}
              >
                {m.role === "user" ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
              </div>
              <div
                className={cn(
                  "rounded-[10px] border px-4 py-3 text-sm leading-relaxed",
                  m.role === "user"
                    ? "rounded-tr-[4px] border-blue-200 bg-blue-100 text-black dark:border-indigo-800 dark:bg-indigo-900/40 dark:text-slate-100"
                    : "rounded-tl-[4px] border-purple-200 bg-purple-100 text-black dark:border-purple-800 dark:bg-purple-900/30 dark:text-slate-100"
                )}
              >
                {m.role === "assistant" ? (
                  <div>
                    <div className="mb-1.5 flex justify-end gap-1.5">
                      <button
                        onClick={() => copyAnswer(m.content, i)}
                        title={copiedIndex === i ? "Copied!" : "Copy answer"}
                        className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-purple-100 text-purple-700 transition-colors hover:bg-purple-200 dark:bg-purple-900/60 dark:text-purple-200 dark:hover:bg-purple-800"
                      >
                        {copiedIndex === i ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        onClick={() => toggleSpeak(m.content, i)}
                        title={speakingIndex === i ? "Stop" : "Read aloud"}
                        className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-purple-100 text-purple-700 transition-colors hover:bg-purple-200 dark:bg-purple-900/60 dark:text-purple-200 dark:hover:bg-purple-800"
                      >
                        {speakingIndex === i ? (
                          <Pause className="h-3.5 w-3.5" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="prose prose-slate max-w-none prose-headings:text-black prose-p:text-black prose-li:text-black prose-img:rounded-lg prose-img:border prose-img:border-purple-200 prose-img:max-h-80 prose-img:w-auto prose-img:mx-auto prose-img:object-contain dark:prose-invert dark:prose-headings:text-slate-100 dark:prose-p:text-slate-100 dark:prose-li:text-slate-100 dark:prose-strong:text-slate-100 dark:prose-img:border-purple-700">
                      <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={urlTransform}>
                        {resolveImageMarkers(m.content, docs.flatMap((d) => d.images))}
                      </ReactMarkdown>
                    </div>
                  </div>
                ) : (
                  <div className="text-black whitespace-pre-wrap dark:text-slate-100">{m.content}</div>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex max-w-3xl gap-3 self-start">
              <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-purple-100 text-purple-900 dark:bg-purple-900 dark:text-purple-200">
                <Bot className="h-4 w-4" />
              </div>
              <div className="flex items-center gap-1 rounded-[10px] rounded-tl-[4px] border border-purple-200 bg-purple-50 px-4 py-3.5 dark:border-purple-800 dark:bg-purple-900/30">
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-purple-400" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-purple-400" style={{ animationDelay: "0.2s" }} />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-purple-400" style={{ animationDelay: "0.4s" }} />
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="flex-shrink-0 border-t border-[var(--border)] px-7 pb-6 pt-5">
          {error && (
            <div className="mb-3 rounded-[10px] border border-red-200 bg-red-50 px-3.5 py-2.5 font-mono text-xs text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
              {error}
            </div>
          )}
          <div className="flex items-end gap-2.5 rounded-2xl border border-purple-200 bg-purple-50 px-3.5 py-2.5 focus-within:border-purple-400 focus-within:bg-white transition-colors duration-200 dark:border-purple-800 dark:bg-purple-900/20 dark:focus-within:border-purple-500 dark:focus-within:bg-purple-900/40">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!hasDocs || loading}
              placeholder="Ask something about your documents…"
              className="max-h-[140px] flex-1 resize-none bg-transparent text-sm outline-none text-black placeholder:text-gray-500 disabled:cursor-not-allowed dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            <button
              onClick={sendMessage}
              disabled={!hasDocs || loading || !input.trim()}
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-purple-200 transition-colors hover:bg-purple-300 disabled:cursor-not-allowed disabled:bg-gray-200 dark:bg-purple-800 dark:hover:bg-purple-700 dark:disabled:bg-purple-950"
            >
              <Send className={cn("h-4 w-4", !hasDocs || loading || !input.trim() ? "text-gray-400 dark:text-slate-500" : "text-purple-900 dark:text-purple-100")} />
            </button>
          </div>
          <div className="mt-2 pl-0.5 font-mono text-[11px] text-[var(--text-dim)]">
            {hasDocs ? "Enter to send · Shift+Enter for new line" : "↑ upload a document first"}
          </div>
        </div>
      </main>
    </div>
  );
}