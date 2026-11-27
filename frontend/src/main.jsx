import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || 'The app could not complete the request.');
    error.status = response.status;
    error.notices = data.notices || [];
    throw error;
  }
  return data;
}

function Home() {
  return <>
    <nav className="site-nav" id="home" aria-label="Main navigation">
      <a className="brand" href="#home"><span className="brand-mark" aria-hidden="true" /> Admission Assistance</a>
      <div className="nav-links"><a href="#about">About</a><a href="#how-it-works">How it works</a>
        <a className="nav-chat" href="#assistant">Ask a question <span aria-hidden="true">↗</span></a>
      </div>
    </nav>
    <section className="hero" aria-labelledby="project-title">
      <div className="hero-art" aria-hidden="true" />
      <p className="eyebrow">Technical education admissions</p>
      <h1 id="project-title"><span>Multilingual</span> <span>Admission</span> <em>Assistance.</em></h1>
      <div className="hero-bottom">
        <p>A chatbot for students and families. Find eligibility rules, fees, scholarships and deadlines in official admission documents. Ask in your own language.</p>
        <a className="hero-button" href="#assistant">Open the assistant <span aria-hidden="true">↓</span></a>
      </div>
    </section>
    <section className="about" id="about">
      <h2>About the project</h2>
      <p>Admission information can be scattered across brochures, fee notices and eligibility schedules. Search them together and open the cited PDF excerpts to check the exact wording before you apply.</p>
    </section>
  </>;
}

function Message({ message }) {
  return <article className={'message ' + message.role}>
    <strong>{message.role === 'user' ? 'You' : 'Admissions assistant'}</strong>
    {message.text && <p dir="auto">{message.text}</p>}
    {message.notice && <p className="status" role="status">{message.notice}</p>}
    {!!message.sources?.length && <details open={!message.text}>
      <summary>Read PDF excerpts and page references</summary>
      {message.sources.map((source, i) => <div className="excerpt" key={i}>
        <b>[{i + 1}] {source.document} · PDF page {source.page}</b>
        <p dir="auto">{source.excerpt}</p>
      </div>)}
    </details>}
  </article>;
}

function Assistant() {
  const [config, setConfig] = useState(null);
  const [files, setFiles] = useState([]);
  const [index, setIndex] = useState(null);
  const [language, setLanguage] = useState('Match my question');
  const [notices, setNotices] = useState([]);
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const chat = useRef(null);

  useEffect(() => {
    api('/api/config').then(setConfig).catch(() => setError('The local backend could not be reached. Restart the launcher.'));
  }, []);
  useEffect(() => {
    if (chat.current) chat.current.scrollTop = chat.current.scrollHeight;
  }, [messages, busy]);

  async function indexDocuments() {
    setBusy('index');
    setError('');
    setNotices([]);
    try {
      const form = new FormData();
      for (const file of files) form.append('files', file);
      const data = await api('/api/index', { method: 'POST', body: form });
      setIndex(data);
      setMessages([]);
      setNotices(data.notices);
    } catch (err) {
      setError(err.message);
      setNotices(err.notices || []);
    } finally {
      setBusy('');
    }
  }

  async function send(event) {
    event.preventDefault();
    const text = question.trim();
    if (!text || busy || !index) return;
    const previous = messages.findLast(message => message.role === 'user')?.text || '';
    setBusy('chat');
    setError('');
    setQuestion('');
    try {
      const data = await api('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ indexId: index.indexId, question: text, previous, language }),
      });
      setMessages(old => [...old, { role: 'user', text }, { role: 'assistant', text: data.answer, notice: data.notice, sources: data.sources }]);
    } catch (err) {
      setQuestion(text);
      setError(err.message);
      if (err.status === 404) setIndex(null);
    } finally {
      setBusy('');
    }
  }

  return <section className="workspace" id="assistant" aria-labelledby="assistant-title">
    <h2 id="assistant-title">Admissions assistant</h2>
    <p className="intro">Add your admission documents, then ask about a course, institution or admission year.</p>
    {error && <p role="alert" className="status">{error}</p>}
    <div className="assistant-grid">
      <div className="sources">
        <h3>Admission documents</h3>
        <label htmlFor="documents">Upload official PDFs</label>
        <input id="documents" type="file" accept=".pdf,application/pdf" multiple disabled={!!busy}
          onChange={event => {
            setFiles(Array.from(event.target.files));
            setIndex(null); setMessages([]); setNotices([]); setError('');
          }} />
        <p className="hint">Up to 12 PDFs, 25 MB each.</p>
        {!!files.length && <ul className="file-list">{files.map((file, i) => <li key={i}>{file.name}</li>)}</ul>}
        {!!config?.localDocuments.length && <p className="hint">From the documents folder: {config.localDocuments.join(', ')}</p>}
        <button className="primary" onClick={indexDocuments} disabled={!!busy || !config || (!files.length && !config.localDocuments.length)}>
          {busy === 'index' ? 'Indexing PDFs…' : 'Index documents'}
        </button>
        {index && <p className="hint" role="status">{index.passages} searchable passages</p>}
        {notices.map((notice, i) => <p className="hint" key={i}>{notice}</p>)}
        <label className="reply-label" htmlFor="language">Reply language</label>
        <select id="language" value={language} onChange={event => setLanguage(event.target.value)}>
          {(config?.languages || ['Match my question']).map(name => <option key={name}>{name}</option>)}
        </select>
      </div>
      <div className="chat">
        <div className="chat-header"><h3>Chat</h3>
          <button className="secondary" disabled={!messages.length || !!busy} onClick={() => setMessages([])}>Clear chat</button>
        </div>
        {config && !config.generationEnabled && <p className="hint">PDF excerpt mode. Add an Inception Labs key to enable generated answers.</p>}
        <div className="conversation" ref={chat} aria-live="polite" aria-busy={busy === 'chat'}>
          {!messages.length && <p className="empty">{index
            ? 'Try “What are the eligibility criteria for this course?”'
            : 'Index an admission PDF to start asking questions.'}</p>}
          {messages.map((message, i) => <Message message={message} key={i} />)}
          {busy === 'chat' && <p className="status">Searching your admission documents…</p>}
        </div>
        <form className="compose" onSubmit={send}>
          <label className="visually-hidden" htmlFor="question">Ask an admission question</label>
          <input id="question" dir="auto" value={question} onChange={event => setQuestion(event.target.value)}
            placeholder="Ask an admission question" maxLength={1000} disabled={!index || !!busy} />
          <button type="submit" className="primary" disabled={!index || !!busy || !question.trim()}>Send</button>
        </form>
      </div>
    </div>
  </section>;
}

function Workflow() {
  return <section className="workflow" id="how-it-works">
    <h2>How it works</h2>
    <div className="workflow-grid">
      <div><h3>Read the PDFs</h3><p>PyPDF extracts text and LangChain splits it into passages linked to their original pages.</p></div>
      <div><h3>Find relevant passages</h3><p>A multilingual Sentence Transformer represents questions and passages as vectors. FAISS finds the closest matches.</p></div>
      <div><h3>Answer with sources</h3><p>Inception Labs Mercury uses those passages to answer in your chosen language. The app displays the PDF page references.</p></div>
    </div>
  </section>;
}

createRoot(document.getElementById('root')).render(<main><Home /><Assistant /><Workflow /></main>);

