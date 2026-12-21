import './mockFetch';
import { installMockFetch } from './mockFetch';
import { createRoot } from 'react-dom/client';
import './harness.css';
import App from '../src/App';

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode') === 'local' ? 'local' : 'onedrive';
try {
  window.localStorage.setItem('bam.storageMode', mode);
  window.localStorage.setItem('bam.localServerUrl', 'http://127.0.0.1:8765');
} catch {
  // ignore
}

installMockFetch();

createRoot(document.getElementById('root')!).render(<App />);
