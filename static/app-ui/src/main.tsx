import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installFonts } from './theme/fonts';
import './theme/noulette.css';
import './theme/careerforge.css';
import './os/os.css';

installFonts();
createRoot(document.getElementById('root')!).render(<App />);
