
import './App.css';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Home from './pages/Home';
import Post1 from './pages/Post1';
import Post2 from './pages/Post2';
import Post3 from './pages/Post3';
import Story1 from './pages/Story1';
import Story2 from './pages/Story2';
import Story3 from './pages/Story3';
import Tweet from './pages/Tweet';

// Camera engine pulls in WebGL + MediaPipe code; load it only when visited.
const LensCam = lazy(() => import('./pages/engines/LensCam'));

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/post1" element={<Post1 />} />
        <Route path="/post2" element={<Post2 />} />
        <Route path="/post3" element={<Post3 />} />
        <Route path="/story1" element={<Story1 />} />
        <Route path="/story2" element={<Story2 />} />
        <Route path="/story3" element={<Story3 />} />
        <Route path="/tweet" element={<Tweet />} />
        <Route
          path="/engines/lens-cam"
          element={
            <Suspense fallback={<div className="grid h-[100dvh] place-items-center bg-ink font-display text-2xl text-white">Loading Lens Cam…</div>}>
              <LensCam />
            </Suspense>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
