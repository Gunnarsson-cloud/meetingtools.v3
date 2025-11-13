"use client";

import { useEffect, useState } from "react";
import JSZip from "jszip";

type Mode = "notes" | "notes+audio";
type Language = "en" | "sv";

interface RecapResponse {
  notes_markdown: string;
  voiceover_script?: string;
  audioBase64?: string | null;
  mimeType?: string | null;
}

interface HistoryItem {
  id: string;
  createdAt: string;
  mode: Mode;
  language: Language;
  title: string;
  hasAudio: boolean;
  templateId?: string | null;
  transcriptSnippet: string;
  notesSnippet: string;
}

const HISTORY_KEY = "meetingRecapHistory";
const THEME_KEY = "meetingRecapTheme";

type TemplateId = "daily-standup" | "weekly-business-review" | "incident-call" | null;

const TEMPLATES: { id: TemplateId; label: string; description: string }[] = [
  {
    id: "daily-standup",
    label: "Daily Standup",
    description: "Short status from each person, blockers and priorities.",
  },
  {
    id: "weekly-business-review",
    label: "Weekly Business Review",
    description: "KPIs, highlights, lowlights and key decisions.",
  },
  {
    id: "incident-call",
    label: "Incident Call",
    description: "Timeline, impact, mitigation and next steps.",
  },
];

export default function Page() {
  const [mode, setMode] = useState<Mode>("notes");
  const [language, setLanguage] = useState<Language>("en");
  const [meetingTitle, setMeetingTitle] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateId>(null);
  const [transcript, setTranscript] = useState("");
  const [loading, setLoading] = useState(false);
  const [notes, setNotes] = useState("");
  const [voiceoverScript, setVoiceoverScript] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("dark");
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const storedTheme =
      (window.localStorage.getItem(THEME_KEY) as "light" | "dark" | null) || "dark";
    setTheme(storedTheme);
    document.body.classList.toggle("light", storedTheme === "light");

    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (raw) {
      try {
        const data = JSON.parse(raw) as HistoryItem[];
        setHistory(data);
      } catch {
        // ignore
      }
    }
  }, []);

  function persistHistory(next: HistoryItem[]) {
    setHistory(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    }
  }

  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(THEME_KEY, next);
      document.body.classList.toggle("light", next === "light");
    }
  }

  function applyTemplate(id: TemplateId) {
    setSelectedTemplate(id);
    const template = TEMPLATES.find((t) => t.id === id);
    if (template && !meetingTitle.trim()) {
      setMeetingTitle(template.label);
    }
  }

  async function handleGenerate() {
    setError(null);
    setNotes("");
    setVoiceoverScript("");
    setAudioUrl(null);
    setAudioBlob(null);

    if (!transcript.trim()) {
      setError("Please paste a transcript or upload text files first.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/recap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript,
          mode,
          language,
          templateId: selectedTemplate,
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Error ${res.status}: ${text}`);
      }

      const data: RecapResponse = await res.json();
      const notesMarkdown = data.notes_markdown || "";
      setNotes(notesMarkdown);
      setVoiceoverScript(data.voiceover_script || "");

      const item: HistoryItem = {
        id: String(Date.now()),
        createdAt: new Date().toISOString(),
        mode,
        language,
        title: meetingTitle || "",
        hasAudio: mode === "notes+audio",
        templateId: selectedTemplate,
        transcriptSnippet: transcript.slice(0, 200),
        notesSnippet: notesMarkdown.slice(0, 200),
      };
      const nextHistory = [item, ...history].slice(0, 30);
      persistHistory(nextHistory);

      if (data.audioBase64 && data.mimeType) {
        const blob = base64ToBlob(data.audioBase64, data.mimeType);
        const url = URL.createObjectURL(blob);
        setAudioBlob(blob);
        setAudioUrl(url);
      }
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  }

  function base64ToBlob(base64: string, mimeType: string) {
    const byteChars = atob(base64);
    const byteNumbers = new Array(byteChars.length);
    for (let i = 0; i < byteChars.length; i++) {
      byteNumbers[i] = byteChars.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    return new Blob([byteArray], { type: mimeType });
  }

  function buildMarkdownWithOptionalTitle(rawNotes: string, title: string): string {
    if (!title.trim()) {
      return rawNotes;
    }
    const trimmed = rawNotes.trimStart();
    // A) Auto-detect existing H1 – om anteckningarna redan börjar med "#", låt dem vara
    if (trimmed.startsWith("#")) {
      return rawNotes;
    }
    return `# ${title.trim()}\n\n${rawNotes}`;
  }

  async function handleDownloadZip() {
    if (!notes) {
      setError("There are no notes to download yet.");
      return;
    }

    const zip = new JSZip();
    const today = new Date().toISOString().slice(0, 10);
    const safeTitle = meetingTitle
      ? meetingTitle.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "")
      : "meeting_recap";

    const notesContent = buildMarkdownWithOptionalTitle(notes, meetingTitle);
    const notesFileName = `${today}_${safeTitle}.md`;
    zip.file(notesFileName, notesContent);

    if (audioBlob) {
      const audioFileName = `${today}_${safeTitle}.mp3`;
      zip.file(audioFileName, audioBlob);
    }

    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const zipName = `${today}_${safeTitle}.zip`;
    a.download = zipName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // D) Download notes only (ingen ZIP)
  async function handleDownloadNotesOnly() {
    if (!notes) {
      setError("There are no notes to download yet.");
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    const safeTitle = meetingTitle
      ? meetingTitle.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "")
      : "meeting_recap";

    const notesContent = buildMarkdownWithOptionalTitle(notes, meetingTitle);
    const fileName = `${today}_${safeTitle}.md`;

    const blob = new Blob([notesContent], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // B + E) Hantera flera filer + drag & drop, slå ihop transcripts
  function handleFiles(files: FileList | File[]) {
    const arr = Array.from(files);
    const allowedExt = ["txt", "md"];

    const filtered = arr.filter((file) => {
      const ext = file.name.split(".").pop()?.toLowerCase();
      return allowedExt.includes(ext || "");
    });

    if (filtered.length === 0) {
      setError("Only .txt and .md files are supported in this version.");
      return;
    }

    const readers = filtered.map(
      (file) =>
        new Promise<{ name: string; content: string }>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            resolve({ name: file.name, content: String(reader.result || "") });
          };
          reader.onerror = () => {
            reject(new Error(`Failed to read file: ${file.name}`));
          };
          reader.readAsText(file);
        })
    );

    Promise.all(readers)
      .then((results) => {
        const merged = results
          .map((r) => `--- ${r.name} ---\n\n${r.content}`)
          .join("\n\n\n");
        setTranscript(merged);
        setError(null);
      })
      .catch((err) => {
        console.error(err);
        setError("Failed to read one or more files.");
      });
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    handleFiles(files);
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (!files || files.length === 0) return;
    handleFiles(files);
  }

  function restoreFromHistory(item: HistoryItem) {
    setMeetingTitle(item.title || "");
    setNotes(item.notesSnippet + (item.notesSnippet.length === 200 ? " ..." : ""));
  }

  function toggleHistoryDetails(id: string) {
    setExpandedHistoryId((prev) => (prev === id ? null : id));
  }

  return (
    <main>
      <div className="app-shell">
        <header className="app-header">
          <div>
            <div className="app-title">
              <span className="logo-dot" />
              <span>Meeting Recap Assistant</span>
            </div>
            <p className="app-subtitle">
              Turn long transcripts into focused notes and a short spoken recap.
            </p>
          </div>
          <div className="controls-row">
            <div className="pill-group" aria-label="Output language">
              <button
                type="button"
                className={language === "en" ? "pill active" : "pill"}
                onClick={() => setLanguage("en")}
              >
                EN · English
              </button>
              <button
                type="button"
                className={language === "sv" ? "pill active" : "pill"}
                onClick={() => setLanguage("sv")}
              >
                SE · Svenska
              </button>
            </div>
            <button type="button" className="icon-button" onClick={toggleTheme}>
              {theme === "light" ? "🌙 Dark mode" : "☀️ Light mode"}
            </button>
          </div>
        </header>

        <section className="card">
          <h2>1. Input</h2>
          <p className="muted" style={{ marginBottom: 12 }}>
            Choose what you want back and which language the notes and audio should use.
          </p>

          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 12 }}>
            <div>
              <strong>Output type</strong>
              <div style={{ marginTop: 6 }}>
                <label>
                  <input
                    type="radio"
                    name="mode"
                    value="notes"
                    checked={mode === "notes"}
                    onChange={() => setMode("notes")}
                  />{" "}
                  Notes only
                </label>
                <br />
                <label>
                  <input
                    type="radio"
                    name="mode"
                    value="notes+audio"
                    checked={mode === "notes+audio"}
                    onChange={() => setMode("notes+audio")}
                  />{" "}
                  Notes + audio recap
                </label>
              </div>
            </div>
            <div>
              <strong>Language for notes & audio</strong>
              <p className="muted" style={{ marginTop: 4 }}>
                EN = English, SE = Swedish (Svenska).
              </p>
            </div>
          </div>

          {/* F) Templates */}
          <div style={{ marginBottom: 16 }}>
            <strong>Template (optional)</strong>
            <p className="muted" style={{ marginTop: 4 }}>
              Pick a template if this meeting follows a recurring format.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={
                    selectedTemplate === t.id ? "secondary" : "icon-button"
                  }
                  onClick={() => applyTemplate(t.id)}
                >
                  {t.label}
                </button>
              ))}
              {selectedTemplate && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setSelectedTemplate(null)}
                >
                  Clear template
                </button>
              )}
            </div>
            {selectedTemplate && (
              <p className="muted" style={{ marginTop: 4 }}>
                {TEMPLATES.find((t) => t.id === selectedTemplate)?.description}
              </p>
            )}
          </div>

          {/* Meeting title */}
          <div style={{ marginBottom: 12 }}>
            <label style={{ display: "block", marginBottom: 4 }}>
              Meeting title (optional)
            </label>
            <input
              type="text"
              placeholder="e.g. Weekly sync with team"
              value={meetingTitle}
              onChange={(e) => setMeetingTitle(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 10px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "var(--surface-alt)",
                color: "var(--fg)",
              }}
            />
            <p className="muted" style={{ marginTop: 4 }}>
              Used for naming the downloaded notes and audio files together with today&apos;s date.
            </p>
          </div>

          {/* File upload (multi-file) */}
          <div style={{ marginBottom: 12 }}>
            <label style={{ display: "block", marginBottom: 4 }}>
              Upload transcript files (.txt, .md)
            </label>
            <input
              type="file"
              multiple
              accept=".txt,.md,text/plain,text/markdown"
              onChange={handleFileInputChange}
            />
            <p className="muted" style={{ marginTop: 4 }}>
              You can select multiple files – they will be merged into a single transcript.
            </p>
          </div>

          {/* Drag & drop + textarea */}
          <div style={{ marginBottom: 12 }}>
            <label style={{ display: "block", marginBottom: 4 }}>Or paste / drop transcript</label>
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              style={{
                border: isDragging ? "1px dashed var(--accent)" : "1px dashed var(--border)",
                borderRadius: 12,
                padding: 8,
                background: isDragging ? "rgba(56, 189, 248, 0.06)" : "transparent",
                transition: "background 0.15s, border-color 0.15s",
              }}
            >
              <p className="muted" style={{ margin: "0 0 4px 0" }}>
                Drag & drop .txt/.md files here, or paste text into the box.
              </p>
              <textarea
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                placeholder="Paste your meeting transcript here..."
              />
            </div>
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="primary" onClick={handleGenerate} disabled={loading}>
              {loading ? "Generating..." : "Generate recap"}
            </button>
            <button type="button" className="secondary" onClick={handleDownloadNotesOnly}>
              Download notes only
            </button>
            <button type="button" className="secondary" onClick={handleDownloadZip}>
              Download ZIP (notes + audio)
            </button>
          </div>

          {error && (
            <p style={{ color: "#f97373", marginTop: 10 }}>
              <strong>Error:</strong> {error}
            </p>
          )}
        </section>

        <section className="grid-2 card">
          <div>
            <h2>2. Notes</h2>
            <pre className="notes">{notes}</pre>
          </div>
          <div>
            <h2>3. Audio recap</h2>
            {audioUrl ? (
              <audio controls src={audioUrl} style={{ width: "100%", marginTop: 8 }}>
                Your browser does not support the audio element.
              </audio>
            ) : (
              <p className="muted" style={{ marginTop: 8 }}>
                No audio generated yet. Select “Notes + audio recap” and generate again.
              </p>
            )}
          </div>
        </section>

        {/* G) End-to-end assistant logs (lokal historik) */}
        <section className="card">
          <h2>Recent recaps (this browser only)</h2>
          {history.length === 0 ? (
            <p className="muted">You haven&apos;t generated any recaps yet.</p>
          ) : (
            <ul className="history-list">
              {history.map((h) => (
                <li key={h.id} className="history-item">
                  <div style={{ flex: 1, marginRight: 8 }}>
                    <div>
                      <strong>
                        {h.title || "Untitled meeting"} ·{" "}
                        {h.mode === "notes" ? "Notes" : "Notes + audio"} ·{" "}
                        {h.language === "en" ? "EN" : "SE"}
                      </strong>{" "}
                      <span className="muted">
                        {" "}
                        {new Date(h.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {h.templateId && (
                      <div className="muted">
                        Template:{" "}
                        {TEMPLATES.find((t) => t.id === h.templateId)?.label || h.templateId}
                      </div>
                    )}
                    <div className="muted">
                      Transcript: {h.transcriptSnippet}
                      {h.transcriptSnippet.length === 200 ? "..." : ""}
                    </div>
                    <div className="muted">
                      Notes: {h.notesSnippet}
                      {h.notesSnippet.length === 200 ? "..." : ""}
                    </div>
                    {expandedHistoryId === h.id && (
                      <div style={{ marginTop: 6 }}>
                        <p className="muted">
                          This log contains only snippets. Full transcripts and notes are not stored
                          to keep things private.
                        </p>
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => restoreFromHistory(h)}
                    >
                      Use title & notes
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => toggleHistoryDetails(h.id)}
                    >
                      {expandedHistoryId === h.id ? "Hide info" : "More info"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <h2>Privacy</h2>
          <p className="muted">
            Your transcript is sent only to this tool&apos;s backend and a language model to generate
            notes and the optional audio recap. The tool itself does not store your transcript or
            full notes beyond the current request. A short local history is kept only in this
            browser (via localStorage) and is never uploaded. Audio, when generated, is returned
            directly to your browser and not stored in a shared database.
          </p>
        </section>
      </div>
    </main>
  );
}
