import React, { useEffect } from 'react';
import {
  Box,
  Compass,
  ExternalLink,
  Layers,
  Sparkles,
  Shapes,
  X,
} from 'lucide-react';

interface AboutModalProps {
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ onClose }) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div
      className="about-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="about-modal glass-pill">
        <header className="about-header">
          <div className="about-brand-block">
            <span className="brand-logo about-brand-logo" aria-hidden="true">
              <span style={{ background: '#f4f6f8' }} />
              <span style={{ background: '#009b48' }} />
              <span style={{ background: '#ff5800' }} />
              <span style={{ background: '#ffd500' }} />
            </span>
            <div>
              <h2 id="about-modal-title" className="about-title">
                About Cubix
              </h2>
              <p className="about-subtitle">
                3D, 4D &amp; Non-Euclidean Twisty Puzzle Studio
              </p>
            </div>
          </div>

          <button
            type="button"
            className="icon-btn about-close-btn"
            onClick={onClose}
            aria-label="Close About dialog"
          >
            <X size={16} />
          </button>
        </header>

        {/* Special Gemini Neon Attribution Banner */}
        <section className="about-neon-banner">
          <div className="about-neon-badge">
            <Sparkles size={14} />
            <span>Made with Gemini Neon</span>
          </div>
          <p className="about-neon-text">
            Cubix&apos;s interactive WebGL engines, 4D polychora &amp; hyperbolic tilings,
            procedural 3D generator lab, and dual articulated 2-bone IK hand models
            (Robot Claw, Human, Android &amp; Skeleton) were crafted collaboratively with{' '}
            <strong>Gemini Neon</strong>.
          </p>
        </section>

        {/* Puzzle Designs, Simulators & Mathematical Origins */}
        <section className="about-section">
          <h3 className="about-section-heading">
            Puzzle Designs, Ideas &amp; Credits
          </h3>

          <div className="about-credits-grid">
            <article className="about-credit-card">
              <div className="about-credit-head">
                <span className="about-credit-icon is-amber">
                  <Box size={15} />
                </span>
                <div>
                  <div className="about-credit-title">Classic &amp; Shapeshifting Cubes</div>
                  <div className="about-credit-authors">
                    Ernő Rubik · Oskar van Deventer · VeryPuzzle / MF8
                  </div>
                </div>
              </div>
              <p className="about-credit-desc">
                Built around <strong>Ernő Rubik&apos;s</strong> 1974 Rubik&apos;s Cube
                (2×2–32×32), <strong>Oskar van Deventer&apos;s</strong> 45°-turning Mixup
                Cube, and the <strong>VeryPuzzle / MF8</strong> Bagua Cube. Procedural 3D
                Lab families draw from Uwe Mèffert (Pyraminx, Megaminx), Tony Durham
                (Skewb), and Adam G. Cowan (Helicopter Cube).
              </p>
            </article>

            <article className="about-credit-card">
              <div className="about-credit-head">
                <span className="about-credit-icon is-emerald">
                  <Layers size={15} />
                </span>
                <div>
                  <div className="about-credit-title">6,383+ 3D Puzzle Library</div>
                  <div className="about-credit-authors">
                    pCubes by Boris Mouradov &amp; Community
                  </div>
                </div>
              </div>
              <p className="about-credit-desc">
                The browsable 3D puzzle catalog is converted into static JSON from the
                open-source <strong>pCubes</strong> twisty-puzzle simulator library and
                Extra XML packs by <strong>Boris Mouradov</strong> and twisty-puzzle
                designers worldwide.
              </p>
              <div className="about-credit-links">
                <a
                  href="https://github.com/BMouradov/pCubes"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="about-link"
                >
                  <span>BMouradov/pCubes</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </article>

            <article className="about-credit-card">
              <div className="about-credit-head">
                <span className="about-credit-icon is-violet">
                  <Shapes size={15} />
                </span>
                <div>
                  <div className="about-credit-title">92 4D Polychora Puzzles</div>
                  <div className="about-credit-authors">
                    MagicCube4D (Don Hatch &amp; Melinda Green) · Magic120Cell (Roice Nelson)
                  </div>
                </div>
              </div>
              <p className="about-credit-desc">
                Stereographically projected 4D Tesseracts (2⁴–5⁴), 5-Cell, 16-Cell,
                24-Cell, 120-Cell, 16 Hypercuboids, 16 Polyhedral Prisms, and 48 Duoprisms
                inspired by <strong>MagicCube4D</strong> and <strong>Magic120Cell</strong>.
              </p>
              <div className="about-credit-links">
                <a
                  href="https://superliminal.com/cube/cube.htm"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="about-link"
                >
                  <span>MagicCube4D</span>
                  <ExternalLink size={11} />
                </a>
                <a
                  href="https://www.gravitation3d.com/magic120cell/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="about-link"
                >
                  <span>Magic120Cell</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </article>

            <article className="about-credit-card">
              <div className="about-credit-head">
                <span className="about-credit-icon is-cyan">
                  <Compass size={15} />
                </span>
                <div>
                  <div className="about-credit-title">42 Non-Euclidean Surfaces</div>
                  <div className="about-credit-authors">
                    MagicTile by Roice Nelson
                  </div>
                </div>
              </div>
              <p className="about-credit-desc">
                Hyperbolic &#123;p,q&#125; Poincaré &amp; Klein disks (Klein Quartic,
                Dyck&apos;s surface), Flat Tori (T²), Klein Bottles (K²), Spherical (S²),
                and Projective Plane (RP²) puzzles inspired by <strong>MagicTile</strong>.
              </p>
              <div className="about-credit-links">
                <a
                  href="https://roice3.org/magictile/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="about-link"
                >
                  <span>MagicTile</span>
                  <ExternalLink size={11} />
                </a>
                <a
                  href="https://github.com/roice3/MagicTile"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="about-link"
                >
                  <span>GitHub</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </article>
          </div>
        </section>

        <footer className="about-footer">
          <span className="about-tech-note">
            Built with React 19 · TypeScript · Three.js · Vite — 100% client-side WebGL
          </span>
          <button
            type="button"
            className="action-btn primary about-done-btn"
            onClick={onClose}
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
};
