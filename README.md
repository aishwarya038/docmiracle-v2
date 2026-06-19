## DocMiracle – Chat With Your Documents

DocMiracle is an AI-powered document chat web application built with Next.js and Groq. It allows users to upload multiple documents and interact with them through a conversational interface. The application generates responses strictly from the uploaded content, supports PDF image and diagram understanding, and provides text-to-speech functionality for an enhanced user experience.

## Overview

DocMiracle transforms static documents into an interactive knowledge base. Users can upload documents in multiple formats (PDF, TXT, MD, CSV, and JSON), ask natural language questions, generate summaries, extract key insights, compare information across documents, and view diagrams or images detected within PDFs. By answering exclusively from the uploaded documents, DocMiracle delivers reliable, context-aware responses while minimizing AI hallucinations.


## Features

- Strict document-only answering — refuses any question that cannot be answered from the uploaded documents. No external knowledge is used.
- Multi-document support — upload up to **5 files** (PDF, TXT, MD, CSV, JSON) and ask questions across all of them.
- Diagram & image detection — automatically detects diagrams, charts, and images inside PDFs using a vision model and can display or explain them.
- Read Aloud — converts AI responses into speech using the browser's built-in Web Speech API.
- Copy & Download — copy individual responses or download the entire conversation as a `.txt` file.
- Dark Mode — persistent light/dark theme support.
- Reliability safeguards — file validation, scanned PDF detection, automatic retry on rate limits, and API key health checks.



## Tech Stack

| Category | Technology |
|----------|------------|
| Framework | Next.js 16 (App Router) |
| Language | JavaScript |
| Styling | Tailwind CSS v4 |
| AI Models | Groq (Llama 3.1 8B Instant, Llama 4 Scout Vision) |
| PDF Processing | pdfjs-dist |
| Markdown Rendering | react-markdown + remark-gfm |
| Icons | lucide-react |
| Text-to-Speech | Browser Web Speech API |
| Deployment | Vercel |



## Setup

### 1. Clone the repository

```bash
git clone https://github.com/yourusername/docmiracle.git
cd docmiracle
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env.local` file in the project root.

```env
GROQ_API_KEY=your_groq_api_key
```

Get a free API key from https://console.groq.com

### 4. Start the development server

```bash
npm run dev
```

Open **http://localhost:3000**



## Usage

1. Upload one or more supported documents.
2. Wait for processing to finish.
3. Ask questions about the uploaded content.
4. View detected diagrams/images when available.
5. Listen to responses using Read Aloud.
6. Copy answers or download the complete chat.



## How It Works

1. **Upload** – Documents are processed entirely on the client. PDF text is extracted while each page is rendered as an image for visual analysis.

2. **Image Detection** – PDF page images are analyzed using a vision model. Pages containing meaningful diagrams, charts, or photos are identified and stored.

3. **Context Injection** – Extracted text from every uploaded document is combined into a structured prompt with file labels.

4. **AI Response Generation** – Groq's Llama model answers questions strictly using the uploaded document context while enforcing document-only guardrails.

5. **Image Rendering** – When relevant, the AI references detected images using hidden placeholders that the frontend replaces with the actual images during rendering.


## Architecture

This project uses **Context-Augmented Generation (CAG)**, where uploaded document content is directly injected into the model prompt.

It does **not** use embeddings, vector databases, semantic search, or Retrieval-Augmented Generation (RAG).



## Project Structure

```text
src/
├── app/
│   ├── page.js                     # Main UI
│   ├── layout.js                   # Root layout
│   ├── globals.css                 # Theme variables
│   └── api/
│       ├── chat/route.js           # Chat endpoint
│       ├── identify-image/route.js # Vision model endpoint
│       └── health/route.js         # API health check
└── lib/
    └── utils.js                    # Utility functions
```


## Known Limitations

| Limit | Value |
|--------|------:|
| Maximum documents | 5 |
| Maximum file size | 15 MB |
| Characters per file | ~1,200 |
| PDF pages scanned for images | 8 |

These values are configurable and can be adjusted depending on API limits and application requirements.



## Future Improvements

- OCR support for scanned PDFs
- Persistent chat history
- Vector database integration (RAG)
- User authentication
- Streaming AI responses
- Drag-and-drop uploads
- Conversation export as PDF

