import { useEffect, useState } from 'react';
import { BookOpen, BrainCircuit, FileText, Search, UploadCloud } from 'lucide-react';

type HealthState = 'checking' | 'online' | 'offline';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

export default function App() {
  const [health, setHealth] = useState<HealthState>('checking');
  const [apiMessage, setApiMessage] = useState('Checking backend connection…');

  useEffect(() => {
    const checkApi = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/health`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data: { status: string; service: string } = await response.json();
        setHealth('online');
        setApiMessage(`${data.service} is responding`);
      } catch {
        setHealth('offline');
        setApiMessage('Cannot reach the API. Make sure the server is running on port 5000.');
      }
    };

    void checkApi();
  }, []);

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Knowledge Hub home">
          <span className="brand-mark"><BrainCircuit size={22} /></span>
          <span>know<span className="brand-accent">ledge</span></span>
        </a>
        <div className="topbar-right">
          <span className="beta-pill">MVP BUILD</span>
          <span className="avatar">S</span>
        </div>
      </header>

      <section className="hero">
        <div className="eyebrow"><span className="eyebrow-dot" /> YOUR ACADEMIC WORKSPACE</div>
        <h1>Make your study material<br /><span>work smarter.</span></h1>
        <p className="hero-copy">Bring your notes together. Ask questions. Understand more.</p>
        <div className="search-box">
          <Search size={19} />
          <span>Ask a question about your study material…</span>
          <kbd>Coming soon</kbd>
        </div>
      </section>

      <section className="section-heading">
        <div>
          <p className="section-kicker">GET STARTED</p>
          <h2>Your knowledge space</h2>
        </div>
        <span className="muted-label">Day 1 · Foundation</span>
      </section>

      <section className="feature-grid">
        <article className="feature-card upload-card">
          <div className="feature-icon"><UploadCloud size={21} /></div>
          <h3>Upload resources</h3>
          <p>Add lecture notes, previous-year questions and lab manuals.</p>
          <span className="card-status">PDF upload · Coming next</span>
        </article>
        <article className="feature-card">
          <div className="feature-icon purple"><BrainCircuit size={21} /></div>
          <h3>Ask your documents</h3>
          <p>Get answers grounded in the material you provide.</p>
          <span className="card-status">Gemini RAG · Planned</span>
        </article>
        <article className="feature-card">
          <div className="feature-icon blue"><FileText size={21} /></div>
          <h3>Organize notes</h3>
          <p>Keep academic resources organized by subject and type.</p>
          <span className="card-status">Resource library · Planned</span>
        </article>
      </section>

      <section className="connection-panel" aria-live="polite">
        <div className="connection-left">
          <span className={`connection-dot ${health}`} />
          <div>
            <strong>Backend connection</strong>
            <p>{apiMessage}</p>
          </div>
        </div>
        <span className={`connection-label ${health}`}>{health.toUpperCase()}</span>
      </section>

      <footer><BookOpen size={15} /> Built for students, powered by knowledge.</footer>
    </main>
  );
}
