"use client";

import React, { useState, useRef, useEffect } from 'react';
import { toPng } from 'html-to-image';

type SlideType = 'thumbnail' | 'slide' | 'closing';

interface Slide {
  type: SlideType;
  text: string;
  fontFamily: string;
  fontSize: number;
  bgColor: string;
  bgImage: string | null;
  bgFit?: 'width' | 'height';
  fontColor: string;
  bold: boolean;
  italic: boolean;
  highlightColor: string;
  highlightedWords: string[];
  currentImage: number;
}

const closingImageArray = [
  'https://via.placeholder.com/675x675/1a1a1a/ffffff?text=Logo+1',
  'https://via.placeholder.com/675x675/2a2a2a/ffffff?text=Logo+2',
  'https://via.placeholder.com/675x675/3a3a3a/ffffff?text=Logo+3',
];

const createNewSlide = (type: SlideType): Slide => ({
  type,
  text: '',
  fontFamily: 'Times New Roman',
  fontSize: 24,
  bgColor: '#FFFFFF',
  bgImage: null,
  bgFit: 'width',
  fontColor: '#000000',
  bold: false,
  italic: false,
  highlightColor: '#ff0000',
  highlightedWords: [],
  currentImage: 0,
});

interface SlideCardProps {
  slide: Slide;
  index: number;
  onSelect?: (index: number) => void;
  onToggleHighlight?: (index: number, word: string) => void;
  setCardRef?: (index: number, node: HTMLDivElement | null) => void;
  className?: string;
}

/** One 625×625 slide. Interactive in the editor; passive in the off-screen export layer. */
function SlideCard({ slide, index, onSelect, onToggleHighlight, setCardRef, className = '' }: SlideCardProps) {
  const style: React.CSSProperties = {
    fontFamily: slide.fontFamily,
    fontSize: `${slide.fontSize}px`,
    backgroundColor: slide.bgColor,
    backgroundImage: slide.bgImage ? `url("${slide.bgImage}")` : 'none',
    backgroundSize: slide.bgImage
      ? (slide.bgFit === 'height' ? 'auto 100%' : '100% auto')
      : 'cover',
    backgroundPosition: 'center center',
    backgroundRepeat: 'no-repeat',
    color: slide.fontColor,
    fontWeight: slide.bold ? 'bold' : 'normal',
    fontStyle: slide.italic ? 'italic' : 'normal',
    position: 'relative' as const,
    width: '625px',
    height: '625px',
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
  };

  const lines = slide.text.split('\n');

  return (
    <div
      ref={(el) => setCardRef?.(index, el)}
      className={`shadow-xl rounded overflow-hidden ${className}`}
      style={style}
      onClick={() => onSelect?.(index)}
    >
      {slide.type === 'closing' ? (
        <>
          <div className="absolute inset-0" style={{
            border: `8px solid ${slide.bgColor}`,
            borderRadius: '0px',
            backgroundColor: slide.bgColor
          }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- html-to-image needs a plain <img> to capture the slide */}
            <img
              src={closingImageArray[slide.currentImage]}
              alt="closing"
              className="w-full h-full object-contain rounded"
            />
          </div>
          <div className="absolute bottom-2 w-full text-center text-gray-400 px-2 whitespace-pre-line">
            {slide.text}
          </div>
        </>
      ) : (
        <div className="p-4 z-10 whitespace-pre-line">
          {lines.map((line, lineIndex) => (
            <React.Fragment key={lineIndex}>
              {line.split(/(\s+)/).map((word, wordIndex) => {
                const trimmed = word.trim();
                if (!trimmed) return word;
                const isHighlighted = slide.highlightedWords.includes(trimmed);
                return (
                  <span
                    key={wordIndex}
                    onClick={(e) => {
                      if (!onToggleHighlight) return;
                      e.stopPropagation();
                      onToggleHighlight(index, trimmed);
                    }}
                    style={{
                      backgroundColor: isHighlighted ? slide.highlightColor : 'transparent',
                      cursor: onToggleHighlight ? 'pointer' : 'default',
                      padding: '0 2px',
                      borderRadius: '4px',
                    }}
                  >
                    {word}
                  </span>
                );
              })}
              {lineIndex < lines.length - 1 && <br />}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

function SquarePost() {
  const [slides, setSlides] = useState<Slide[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [downloading, setDownloading] = useState(false);
  const exportRefs = useRef<(HTMLDivElement | null)[]>([]);
  const previewRef = useRef<HTMLDivElement | null>(null);

  const addSlide = () => {
    const type = slides.length === 0 ? 'thumbnail' : 'slide';
    const newSlide = createNewSlide(type);
    setSlides([...slides, newSlide]);
    setSelectedIndex(slides.length);
  };

  const addClosingSlide = () => {
    const newSlide = createNewSlide('closing');
    setSlides([...slides, newSlide]);
    setSelectedIndex(slides.length);
  };

  // Ctrl + ↑/↓ adjusts the selected slide's font size.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (selectedIndex === null || !e.ctrlKey) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
      const step = e.key === 'ArrowUp' ? 2 : e.key === 'ArrowDown' ? -2 : 0;
      if (!step) return;
      e.preventDefault();
      setSlides((prev) => prev.map((slide, i) =>
        i === selectedIndex ? { ...slide, fontSize: Math.min(72, Math.max(12, slide.fontSize + step)) } : slide,
      ));
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedIndex]);

  const updateSlide = <K extends keyof Slide>(index: number, key: K, value: Slide[K]) => {
    setSlides((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [key]: value };
      return updated;
    });
  };

  const updateAllSlides = <K extends keyof Slide>(key: K, value: Slide[K]) => {
    setSlides((prev) => prev.map(slide => ({ ...slide, [key]: value })));
  };

  /** Export every slide as a high-resolution PNG (rendered off-screen at full size). */
  const downloadAllSlides = async () => {
    if (!slides.length || downloading) return;
    setDownloading(true);
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

      for (let index = 0; index < slides.length; index += 1) {
        const node = exportRefs.current[index];
        if (!node) continue;
        const dataUrl = await toPng(node, {
          cacheBust: true,
          pixelRatio: Math.max(2, window.devicePixelRatio * 2),
          skipAutoScale: true,
          // Slides use system fonts; skipping web-font embedding avoids reading the
          // cross-origin Google Fonts stylesheet (which the browser blocks).
          skipFonts: true,
        });
        const link = document.createElement('a');
        link.download = `square-post-slide-${index + 1}.png`;
        link.href = dataUrl;
        link.click();
      }
    } catch (error) {
      console.error('Download failed', error);
      alert('Could not export slides. Please check images/fonts and try again.');
    } finally {
      setDownloading(false);
    }
  };

  const toggleHighlight = (index: number, word: string) => {
    const slide = slides[index];
    const updatedWords = slide.highlightedWords.includes(word)
      ? slide.highlightedWords.filter(w => w !== word)
      : [...slide.highlightedWords, word];
    updateSlide(index, 'highlightedWords', updatedWords);
  };

  const changeClosingImage = (index: number, direction: number) => {
    const slide = slides[index];
    const newImageIndex = 
      (slide.currentImage + direction + closingImageArray.length) % closingImageArray.length;
    updateSlide(index, 'currentImage', newImageIndex);
  };

  return (
    <div className="flex flex-col items-center p-4">
      <div className="relative w-full max-w-[720px] overflow-hidden" ref={previewRef}>
        {selectedIndex !== null && slides[selectedIndex] && (
          <div className="relative inline-block">
            <div className="relative">
              <SlideCard
                slide={slides[selectedIndex]}
                index={selectedIndex}
                onSelect={setSelectedIndex}
                onToggleHighlight={toggleHighlight}
                className="m-2"
              />
            </div>
            {/* Top left corner circle */}
            <div 
              className={`absolute w-3 h-3 rounded-full bg-red-500 transition-colors duration-200 cursor-pointer ${
                slides[selectedIndex].bgColor === '#000000' ? 'hover:bg-black' : 'hover:bg-white'
              }`}
              style={{ zIndex: 1000, top: '8px', left: '8px' }}
            ></div>
          </div>
        )}

        {selectedIndex !== null && slides[selectedIndex]?.type === 'closing' && (
          <div className="flex justify-center mt-4 space-x-4">
            <button 
              onClick={() => changeClosingImage(selectedIndex, -1)}
              className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-lg shadow-md transition-colors"
            >
              Previous Logo
            </button>
            <button 
              onClick={() => changeClosingImage(selectedIndex, 1)}
              className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-lg shadow-md transition-colors"
            >
              Next Logo
            </button>
          </div>
        )}

        <div className="flex justify-between items-center mt-4">
          <button
            onClick={() =>
              setSelectedIndex((prev) => prev === null ? 0 : (prev - 1 + slides.length) % slides.length)
            }
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg shadow-md transition-colors"
            disabled={slides.length <= 1}
          >
            Prev Slide
          </button>

          <div className="flex space-x-2">
            <button
              onClick={() => {
                if (selectedIndex !== null) {
                  const updatedSlides = slides.filter((_, idx) => idx !== selectedIndex);
                  setSlides(updatedSlides);
                  setSelectedIndex((prev) =>
                    updatedSlides.length === 0 ? null : Math.max(0, (prev || 0) - 1)
                  );
                }
              }}
              className="p-2 bg-red-600 hover:bg-red-700 text-white rounded-full shadow-md transition-colors"
              title="Delete Current Slide"
            >
              🗑️
            </button>
            <button
              onClick={() => {
                setSlides([]);
                setSelectedIndex(null);
              }}
              className="p-2 bg-red-600 hover:bg-red-700 text-white rounded-full shadow-md transition-colors"
              title="Delete All Slides"
            >
              🧹
            </button>
          </div>

          <button
            onClick={() =>
              setSelectedIndex((prev) => prev === null ? 0 : (prev + 1) % slides.length)
            }
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg shadow-md transition-colors"
            disabled={slides.length <= 1}
          >
            Next Slide
          </button>
        </div>

      </div>

      <div className="mt-4 flex space-x-2">
        <button
          className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg shadow-md transition-colors"
          onClick={() => {
            if (previewRef.current) {
              const rect = previewRef.current.getBoundingClientRect();
              const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
              // Account for the m-2 margin (8px) minus 1px to show white background
              const targetPosition = scrollTop + rect.top + 7;
              
              window.scrollTo({ 
                top: targetPosition, 
                behavior: 'smooth'
              });
            }
          }}
        >
          Position for SS
        </button>
        <button
          className="px-4 py-2 bg-green-500 hover:bg-green-600 text-white rounded-lg shadow-md transition-colors"
          onClick={slides.length === 0 ? addSlide : slides.find(s => s.type === 'closing') ? undefined : addSlide}
          disabled={!!slides.find(s => s.type === 'closing')}
        >
          {slides.length === 0
            ? 'Add Thumbnail'
            : slides.find(s => s.type === 'closing')
            ? 'All Slides Added'
            : 'Add Slide'}
        </button>
        {slides.length > 0 && !slides.find(s => s.type === 'closing') && (
          <button
            className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg shadow-md transition-colors"
            onClick={addClosingSlide}
          >
            Add Closing Slide
          </button>
        )}
        <button
          className="px-4 py-2 bg-black hover:bg-gray-800 text-white rounded-lg shadow-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          onClick={downloadAllSlides}
          disabled={!slides.length || downloading}
        >
          {downloading ? 'Downloading…' : 'Download All (HQ)'}
        </button>
      </div>

      {selectedIndex !== null && slides[selectedIndex] && (
        <div className="w-full max-w-4xl p-8 mt-8 rounded-2xl shadow-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-gray-100 border border-slate-700">
          <div className="flex items-center justify-between mb-8">
            <h2 className="font-bold text-2xl text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-purple-400">
              Slide #{selectedIndex + 1} Controls
            </h2>
            <div className="flex items-center space-x-2 px-3 py-1 bg-slate-700 rounded-full">
              <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
              <span className="text-sm text-slate-300">Live Preview</span>
            </div>
          </div>
          
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-6">
              <div className="bg-slate-800/50 backdrop-blur-sm p-6 rounded-xl border border-slate-600/50">
                <div className="flex items-center mb-4">
                  <div className="w-8 h-8 bg-gradient-to-r from-emerald-400 to-teal-400 rounded-lg flex items-center justify-center mr-3">
                    <span className="text-slate-900 font-bold text-sm">T</span>
                  </div>
                  <label className="text-lg font-semibold text-slate-200">
                    Content
                  </label>
                </div>
                <textarea
                  className="w-full p-4 border-2 border-slate-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-slate-700/50 text-white placeholder-slate-400 transition-all duration-200 resize-none shadow-inner"
                  value={slides[selectedIndex].text}
                  onChange={(e) => updateSlide(selectedIndex, 'text', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      updateSlide(selectedIndex, 'text', slides[selectedIndex].text + '\n');
                    }
                  }}
                  rows={5}
                  placeholder="Enter your slide content here..."
                />
                <div className="mt-2 text-xs text-slate-400 flex items-center">
                  <span className="mr-2">💡</span>
                  <span>Press Enter to add new lines, click words in preview to highlight</span>
                </div>
              </div>

              <div className="bg-slate-800/50 backdrop-blur-sm p-6 rounded-xl border border-slate-600/50">
                <div className="flex items-center mb-6">
                  <div className="w-8 h-8 bg-gradient-to-r from-violet-400 to-purple-400 rounded-lg flex items-center justify-center mr-3">
                    <span className="text-slate-900 font-bold text-sm">Aa</span>
                  </div>
                  <label className="text-lg font-semibold text-slate-200">
                    Typography
                  </label>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <label className="block text-sm font-medium text-slate-300">
                      Font Family
                    </label>
                    <div className="relative">
                      <select
                        className="w-full p-3 border-2 border-slate-600 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500 bg-slate-700/50 text-white appearance-none cursor-pointer transition-all duration-200"
                        value={slides[selectedIndex].fontFamily}
                        onChange={(e) => updateSlide(selectedIndex, 'fontFamily', e.target.value)}
                      >
                        <option value="Times New Roman">Times New Roman (Default)</option>
                        <option value="sans-serif">Sans-serif </option>
                        <option value="serif">Serif (Classic)</option>
                        <option value="monospace">Monospace (Code)</option>
                        <option value="Arial">Arial</option>
                        <option value="Georgia">Georgia</option>
                        <option value="Courier New">Courier New</option>
                        <option value="Trebuchet MS">Trebuchet MS</option>
                        <option value="Verdana">Verdana</option>
                        <option value="Comic Sans MS">Comic Sans MS</option>
                        <option value="Impact">Impact</option>
                        <option value="Lucida Console">Lucida Console</option>
                      </select>
                      <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none">
                        <svg className="w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <label className="block text-sm font-medium text-slate-300">
                      Font Size
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        className="w-full p-3 border-2 border-slate-600 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500 bg-slate-700/50 text-white transition-all duration-200"
                        value={slides[selectedIndex].fontSize}
                        onChange={(e) => updateSlide(selectedIndex, 'fontSize', +e.target.value)}
                        min="12"
                        max="72"
                      />
                      <div className="absolute inset-y-0 right-0 flex items-center pr-3">
                        <span className="text-xs text-slate-400">px</span>
                      </div>
                    </div>
                    <div className="text-xs text-slate-400">
                      Use Ctrl + ↑/↓ for quick adjustment
                    </div>
                  </div>
                </div>

                <div className="mt-6 p-4 bg-slate-700/30 rounded-lg">
                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex items-center cursor-pointer group">
                      <div className="relative">
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={slides[selectedIndex].bold}
                          onChange={(e) => updateSlide(selectedIndex, 'bold', e.target.checked)}
                        />
                        <div className={`w-12 h-6 rounded-full transition-colors duration-200 ${
                          slides[selectedIndex].bold ? 'bg-blue-500' : 'bg-slate-600'
                        }`}>
                          <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-all duration-200 ${
                            slides[selectedIndex].bold ? 'translate-x-6' : 'translate-x-0.5'
                          } mt-0.5`}></div>
                        </div>
                      </div>
                      <span className="ml-3 text-sm font-medium text-slate-300 group-hover:text-white transition-colors">
                        <strong>Bold</strong>
                      </span>
                    </label>

                    <label className="inline-flex items-center cursor-pointer group">
                      <div className="relative">
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={slides[selectedIndex].italic}
                          onChange={(e) => updateSlide(selectedIndex, 'italic', e.target.checked)}
                        />
                        <div className={`w-12 h-6 rounded-full transition-colors duration-200 ${
                          slides[selectedIndex].italic ? 'bg-blue-500' : 'bg-slate-600'
                        }`}>
                          <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-all duration-200 ${
                            slides[selectedIndex].italic ? 'translate-x-6' : 'translate-x-0.5'
                          } mt-0.5`}></div>
                        </div>
                      </div>
                      <span className="ml-3 text-sm font-medium text-slate-300 group-hover:text-white transition-colors">
                        <em>Italic</em>
                      </span>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <div className="bg-slate-800/50 backdrop-blur-sm p-6 rounded-xl border border-slate-600/50">
                <div className="flex items-center mb-6">
                  <div className="w-8 h-8 bg-gradient-to-r from-pink-400 to-rose-400 rounded-lg flex items-center justify-center mr-3">
                    <span className="text-slate-900 font-bold text-sm">🎨</span>
                  </div>
                  <label className="text-lg font-semibold text-slate-200">
                    Colors
                  </label>
                </div>
                
                <div className="space-y-6">
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-3">
                      Background
                    </label>
                    <div className="flex items-center space-x-3">
                      <button
                        className={`flex-1 px-4 py-3 rounded-lg border-2 transition-all duration-200 ${
                          slides[selectedIndex].bgColor === '#000000'
                            ? 'border-blue-500 bg-slate-700/50 text-white'
                            : 'border-slate-500 bg-slate-600/30 text-slate-300'
                        }`}
                        onClick={() => updateAllSlides('bgColor', '#000000')}
                      >
                        <div className="flex items-center justify-center space-x-2">
                          <div className="w-4 h-4 bg-black rounded border border-slate-400"></div>
                          <span className="text-sm font-medium">Black</span>
                        </div>
                      </button>
                      <button
                        className={`flex-1 px-4 py-3 rounded-lg border-2 transition-all duration-200 ${
                          slides[selectedIndex].bgColor === '#FFFFFF'
                            ? 'border-blue-500 bg-slate-700/50 text-white'
                            : 'border-slate-500 bg-slate-600/30 text-slate-300'
                        }`}
                        onClick={() => updateAllSlides('bgColor', '#FFFFFF')}
                      >
                        <div className="flex items-center justify-center space-x-2">
                          <div className="w-4 h-4 bg-white rounded border border-slate-400"></div>
                          <span className="text-sm font-medium">White</span>
                        </div>
                      </button>
                    </div>
                  </div>
                  <div className="mt-6">
                    <label className="block text-sm font-medium text-slate-300 mb-3">
                      Background Image
                    </label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const reader = new FileReader();
                          reader.onload = (ev) => {
                            const dataUrl = ev.target?.result as string;
                            updateSlide(selectedIndex, 'bgImage', dataUrl);
                          };
                          reader.readAsDataURL(file);
                        }
                      }}
                      className="w-full text-sm text-slate-300"
                    />
                    {slides[selectedIndex].bgImage && (
                      <div className="mt-2 flex items-center space-x-2">
                        <div className="flex items-center space-x-2">
                          <button
                            className={`px-3 py-1 rounded-md transition ${slides[selectedIndex].bgFit === 'width' ? 'bg-blue-500 text-white' : 'bg-slate-600 text-slate-200'}`}
                            onClick={() => updateSlide(selectedIndex, 'bgFit', 'width')}
                          >
                            Fit Width
                          </button>
                          <button
                            className={`px-3 py-1 rounded-md transition ${slides[selectedIndex].bgFit === 'height' ? 'bg-blue-500 text-white' : 'bg-slate-600 text-slate-200'}`}
                            onClick={() => updateSlide(selectedIndex, 'bgFit', 'height')}
                          >
                            Fit Height
                          </button>
                        </div>

                        <button
                          className="px-3 py-1 bg-red-500 text-white rounded-md"
                          onClick={() => updateSlide(selectedIndex, 'bgImage', null)}
                        >
                          Remove Image
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-3">
                      Text Color
                    </label>
                    <div className="flex items-center space-x-3 p-3 bg-slate-700/30 rounded-lg">
                      <input
                        type="color"
                        className="w-12 h-12 rounded-xl cursor-pointer border-2 border-slate-500 shadow-inner"
                        value={slides[selectedIndex].fontColor}
                        onChange={(e) => updateSlide(selectedIndex, 'fontColor', e.target.value)}
                      />
                      <div className="flex-1">
                        <div className="text-sm font-mono text-slate-200">{slides[selectedIndex].fontColor}</div>
                        <div className="text-xs text-slate-400">Text color</div>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-3">
                      Highlight
                    </label>
                    <div className="flex items-center space-x-3 p-3 bg-slate-700/30 rounded-lg">
                      <input
                        type="color"
                        className="w-12 h-12 rounded-xl cursor-pointer border-2 border-slate-500 shadow-inner"
                        value={slides[selectedIndex].highlightColor}
                        onChange={(e) => updateSlide(selectedIndex, 'highlightColor', e.target.value)}
                      />
                      <div className="flex-1">
                        <div className="text-sm font-mono text-slate-200">{slides[selectedIndex].highlightColor}</div>
                        <div className="text-xs text-slate-400">Highlight color</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="bg-slate-800/50 backdrop-blur-sm p-6 rounded-xl border border-slate-600/50">
                <div className="flex items-center mb-6">
                  <div className="w-8 h-8 bg-gradient-to-r from-green-400 to-emerald-400 rounded-lg flex items-center justify-center mr-3">
                    <span className="text-slate-900 font-bold text-sm">⬇</span>
                  </div>
                  <label className="text-lg font-semibold text-slate-200">
                    Export
                  </label>
                </div>
                
                <div className="space-y-4">
                  <button 
                    className="px-4 py-2 bg-green-500 text-white rounded-md hover:bg-red-500 transition w-full"
                    onClick={() => navigator.clipboard.writeText(`Explain the meaning of the following term or phrase in simple and clear language. Then, identify which of the following domains it is most relevant to (you may list multiple domains if applicable):

Software Development, Hardware Engineering, Artificial Intelligence, Cybersecurity, Cloud Computing, Networking & Communication, Machine Learning,Database Management Systems, Embedded Systems, Internet of Things (IoT), Data Science, Blockchain & Cryptography, Operating Systems, DevOps & Automation, Computer Vision, Quantum Computing, Human-Computer Interaction, Virtual & Augmented Reality (VR/AR), Edge Computing, Natural Language Processing (NLP), Game Development, Healthcare & Medicine, Law & Order, Crime & Forensics, Politics & Governance, Military & Defense, Futuristic & Sci-fi, Real Estate, Education & Learning, Finance & Banking, Business & Management, Marketing & Advertising, Social Media & Communication, Environmental Science, Biotechnology, Automotive & Transportation, Aerospace & Aviation, Robotics, Agriculture & Food Tech, Energy & Utilities, Urban Planning & Smart Cities, E-commerce & Retail, Logistics & Supply Chain, Ethics & Philosophy, Psychology & Human Behavior, Space Exploration, Tourism & Hospitality, Entertainment & Media, Sports & Fitness, Art & Design, History & Anthropology.

Also provide a few real-world examples or scenarios where this term is used. Provide your response in the following format: Domain:....(provide 1-2 out of the above).(copy option)  sub domain:....(provide 2 to 4 not necessarily from the above )(copy option) slide 1:(Tell about the topic in 50 words) (copy option), slide 2:(tell more about the topic in 50 words)(copy option) ...you can increase the no of slides as per your convenience. 

The term / phrase is: 
`)}
                  >
                    Copy Prompt 1
                  </button>
                  <button 
                    className="px-4 py-2 bg-amber-300 text-white rounded-md hover:bg-cyan-400 transition w-full"
                    onClick={() => navigator.clipboard.writeText(`Hey there, I want you to provide a nice, short(about 60 words) long caption for a post that i am going to be making on instagram, ensure that you add hashtags as well but don't mention my name anywhere and don't put it inside any types of quotes since i will directly copy and past it(if possible then also add the link to the documentation related to it), the post is about:
`)}
                  >
                    Copy Prompt 2
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div
        aria-hidden
        style={{ position: 'fixed', left: '-10000px', top: 0, pointerEvents: 'none', zIndex: -1 }}
      >
        {slides.map((slide, index) => (
          <div key={`export-${index}`} className="mb-2">
            <SlideCard
              slide={slide}
              index={index}
              setCardRef={(cardIndex, node) => {
                exportRefs.current[cardIndex] = node;
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export default SquarePost;