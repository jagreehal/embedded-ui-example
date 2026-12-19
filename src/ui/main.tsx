import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { notifyHost, view } from './embed.ts';
import { AccreditationForm } from './accreditation-form.tsx';
import { PassportForm } from './passport-form.tsx';
import './style.css';

const Embed = () => {
  const [expired, setExpired] = useState(false);

  const handleExpired = (): void => {
    setExpired(true);
    notifyHost({ type: 'session.expired' });
  };

  if (expired) {
    return <p role="alert">Your session has expired. Please reopen this form.</p>;
  }

  return view === 'accreditation' ? <AccreditationForm onExpired={handleExpired} /> : <PassportForm onExpired={handleExpired} />;
};

const root = document.querySelector('#root');

if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <Embed />
    </StrictMode>,
  );

  // The agency's page can't measure a frame on another site, so the frame reports its own height.
  new ResizeObserver(() => {
    notifyHost({ type: 'resize', height: document.documentElement.offsetHeight });
  }).observe(document.documentElement);
}
