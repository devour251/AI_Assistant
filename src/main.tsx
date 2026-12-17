import {createRoot} from 'react-dom/client';
import App from '../apps/desktop/src/App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);
