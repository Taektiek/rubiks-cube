import React, { useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AXIS_SYMMETRY_PRESETS,
  BASE_SOLID_OPTIONS,
  CustomPuzzleDesign,
  DesignerAxisGroup,
  PCUBES_XML_SNIPPETS,
  designToPCubesXml,
} from '../puzzle/pcubesXmlEngine';

interface PCubesDesignerPanelProps {
  mode: 'designer' | 'xml';
  design: CustomPuzzleDesign;
  onChangeDesign: (next: CustomPuzzleDesign) => void;
  xmlText: string;
  onChangeXml: (nextXml: string) => void;
  onCompileXml: (xml: string) => void;
  onSwitchToXmlWithDesign: () => void;
  compileError: string | null;
}

export const PCubesDesignerPanel: React.FC<PCubesDesignerPanelProps> = ({
  mode,
  design,
  onChangeDesign,
  xmlText,
  onChangeXml,
  onCompileXml,
  onSwitchToXmlWithDesign,
  compileError,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [copied, setCopied] = useState(false);

  const handleDownloadXml = (text: string, filenameBase: string) => {
    const slug = (filenameBase || 'custom-puzzle')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const blob = new Blob([text], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug || 'custom-puzzle'}.xml`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCopyXml = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (content.trim()) {
        onChangeXml(content);
        onCompileXml(content);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const updateAxis = (id: string, patch: Partial<DesignerAxisGroup>) => {
    onChangeDesign({
      ...design,
      axes: design.axes.map((ax) => (ax.id === id ? { ...ax, ...patch } : ax)),
    });
  };

  const removeAxis = (id: string) => {
    onChangeDesign({
      ...design,
      axes: design.axes.filter((ax) => ax.id !== id),
    });
  };

  const addCustomAxis = () => {
    const nextIdx = design.axes.length + 1;
    onChangeDesign({
      ...design,
      axes: [
        ...design.axes,
        {
          id: `ax-${Date.now()}`,
          label: `Axis ${nextIdx}`,
          norm: [1, 1, 0],
          base: [0, 0, 0],
          planes: '-0.22; 0.22',
          turningAngle: 'Pi',
        },
      ],
    });
  };

  if (mode === 'xml') {
    return (
      <div className="lab-xml-panel">
        <div className="lab-section-title">Starter pCubes XML Templates</div>
        <div className="lab-kind-grid">
          {PCUBES_XML_SNIPPETS.map((s) => (
            <button
              key={s.id}
              type="button"
              className="turn-chip"
              title={`Load ${s.label} (${s.badge})`}
              onClick={() => {
                onChangeXml(s.xml);
                onCompileXml(s.xml);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="lab-xml-toolbar">
          <button
            type="button"
            className="turn-chip lab-chip-active"
            onClick={() => onCompileXml(xmlText)}
            title="Compile XML into live 3D puzzle (Ctrl+Enter)"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <Play size={12} />
            <span>Compile</span>
          </button>

          <button
            type="button"
            className="turn-chip"
            onClick={() => fileInputRef.current?.click()}
            title="Import a pCubes .xml file from disk"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <Upload size={12} />
            <span>Import</span>
          </button>

          <button
            type="button"
            className="turn-chip"
            onClick={() => handleDownloadXml(xmlText, 'cubix-puzzle')}
            title="Download current puzzle as pCubes .xml"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <Download size={12} />
            <span>Export .xml</span>
          </button>

          <button
            type="button"
            className="turn-chip"
            onClick={() => handleCopyXml(xmlText)}
            title="Copy XML to clipboard"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xml,text/xml,application/xml"
            style={{ display: 'none' }}
            onChange={handleFileUpload}
          />
        </div>

        {compileError && (
          <div className="lab-xml-error" role="alert">
            {compileError}
          </div>
        )}

        <textarea
          className="lab-xml-editor"
          spellCheck={false}
          value={xmlText}
          onChange={(e) => onChangeXml(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              onCompileXml(xmlText);
            }
          }}
          aria-label="pCubes XML source code editor"
        />

        <div className="lab-xml-hint">
          Supports <code>&lt;Script&gt;</code> (<code>W := 0.5; Phi</code>),{' '}
          <code>&lt;Axes&gt;</code> (<code>NormVector</code>, <code>BaseVector</code>,{' '}
          <code>PlaneDistances</code>, <code>TurningAngles</code>), and{' '}
          <code>&lt;Figure&gt;</code> (<code>LoadFrom</code>, <code>CutByPlane</code>,{' '}
          <code>Scale</code>, <code>Rotate</code>, <code>Circle</code>,{' '}
          <code>SplitByAxes</code>, <code>MergeByBox</code>, <code>RemoveByBox</code>,{' '}
          <code>MonoColor</code>). Press <code>Ctrl+Enter</code> to compile.
        </div>
      </div>
    );
  }

  // Visual Designer Mode
  return (
    <div className="lab-designer-panel">
      <div className="lab-designer-meta-row">
        <input
          type="text"
          className="lab-text-input"
          value={design.name}
          onChange={(e) => onChangeDesign({ ...design, name: e.target.value })}
          placeholder="Puzzle name"
          aria-label="Puzzle name"
        />
        <button
          type="button"
          className="turn-chip"
          onClick={onSwitchToXmlWithDesign}
          title="Open and customize this puzzle's generated pCubes XML"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
        >
          <Code2 size={12} />
          <span>XML</span>
        </button>
        <button
          type="button"
          className="turn-chip"
          onClick={() => handleDownloadXml(designToPCubesXml(design), design.name)}
          title="Export design as pCubes .xml file"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
        >
          <Download size={12} />
        </button>
      </div>

      <div className="lab-section-title" style={{ marginTop: 10 }}>
        Base Polyhedron
      </div>
      <div className="lab-kind-grid">
        {BASE_SOLID_OPTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`turn-chip ${design.baseSolid === s.id ? 'lab-chip-active' : ''}`}
            onClick={() => onChangeDesign({ ...design, baseSolid: s.id })}
          >
            {s.label}
          </button>
        ))}
      </div>

      {design.baseSolid === 'prism' && (
        <label className="lab-slider-row" style={{ marginTop: 8 }}>
          <span>Prism Sides</span>
          <input
            type="range"
            min={3}
            max={12}
            step={1}
            value={design.prismSides}
            onChange={(e) => onChangeDesign({ ...design, prismSides: Number(e.target.value) })}
          />
          <span className="lab-val">{design.prismSides}</span>
        </label>
      )}

      <div className="lab-section-title" style={{ marginTop: 10 }}>
        Axis Symmetry &amp; Cut Planes
      </div>
      <div className="lab-kind-grid">
        {AXIS_SYMMETRY_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="turn-chip"
            onClick={() => onChangeDesign({ ...design, axes: p.axes() })}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="lab-axes-list">
        {design.axes.map((ax, idx) => (
          <div key={ax.id} className="lab-axis-card">
            <div className="lab-axis-head">
              <span className="lab-axis-title">
                A{idx + 1} · {ax.label}
              </span>
              <button
                type="button"
                className="lab-axis-del"
                onClick={() => removeAxis(ax.id)}
                title="Remove axis"
                aria-label={`Remove axis ${idx + 1}`}
              >
                <Trash2 size={12} />
              </button>
            </div>
            <div className="lab-axis-fields">
              <label className="lab-mini-field">
                <span>Normal (x,y,z)</span>
                <div className="lab-vec3-row">
                  {([0, 1, 2] as const).map((ci) => (
                    <input
                      key={ci}
                      type="number"
                      step={0.25}
                      className="lab-num-input"
                      value={ax.norm[ci]}
                      onChange={(e) => {
                        const next: [number, number, number] = [...ax.norm] as [number, number, number];
                        next[ci] = Number(e.target.value) || 0;
                        updateAxis(ax.id, { norm: next });
                      }}
                    />
                  ))}
                </div>
              </label>
              <label className="lab-mini-field">
                <span>Cut Planes</span>
                <input
                  type="text"
                  className="lab-text-input mono"
                  value={ax.planes}
                  onChange={(e) => updateAxis(ax.id, { planes: e.target.value })}
                  placeholder="-D; D"
                />
              </label>
              <label className="lab-mini-field">
                <span>Turn Angle</span>
                <input
                  type="text"
                  className="lab-text-input mono"
                  value={ax.turningAngle}
                  onChange={(e) => updateAxis(ax.id, { turningAngle: e.target.value })}
                  placeholder="Pi / 2"
                />
              </label>
            </div>
          </div>
        ))}
        <button
          type="button"
          className="turn-chip"
          onClick={addCustomAxis}
          style={{ width: '100%', justifyContent: 'center', display: 'inline-flex', alignItems: 'center', gap: 5 }}
        >
          <Plus size={12} />
          <span>Add Rotation Axis</span>
        </button>
      </div>

      <div className="lab-section-title" style={{ marginTop: 10 }}>
        Shape &amp; pCubes Modifiers
      </div>
      <div className="lab-param-stack">
        {(['scaleX', 'scaleY', 'scaleZ'] as const).map((field, idx) => (
          <label key={field} className="lab-slider-row">
            <span>Stretch {['X', 'Y', 'Z'][idx]}</span>
            <input
              type="range"
              min={0.4}
              max={1.8}
              step={0.05}
              value={design[field]}
              onChange={(e) => onChangeDesign({ ...design, [field]: Number(e.target.value) })}
            />
            <span className="lab-val">{design[field].toFixed(2)}</span>
          </label>
        ))}

        <label className="lab-slider-row">
          <span>Ghost Twist</span>
          <input
            type="range"
            min={0}
            max={45}
            step={1}
            value={design.ghostAngleDeg}
            onChange={(e) => onChangeDesign({ ...design, ghostAngleDeg: Number(e.target.value) })}
          />
          <span className="lab-val">{design.ghostAngleDeg}°</span>
        </label>

        <div className="lab-kind-grid">
          {(
            [
              ['none', 'No Bandage'],
              ['2x2x2', '2×2×2 Block'],
              ['bar', '1×1×3 Bar'],
              ['bicube', 'Bicube Pair'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`turn-chip ${design.bandagePreset === id ? 'lab-chip-active' : ''}`}
              onClick={() => onChangeDesign({ ...design, bandagePreset: id })}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="lab-check-row">
          <input
            type="checkbox"
            checked={design.crazyCircle}
            onChange={(e) => onChangeDesign({ ...design, crazyCircle: e.target.checked })}
          />
          <span>Crazy Circle Face Cut (Radius {design.crazyRadius.toFixed(2)})</span>
        </label>
        {design.crazyCircle && (
          <label className="lab-slider-row">
            <span>Circle Radius</span>
            <input
              type="range"
              min={0.18}
              max={0.44}
              step={0.02}
              value={design.crazyRadius}
              onChange={(e) => onChangeDesign({ ...design, crazyRadius: Number(e.target.value) })}
            />
            <span className="lab-val">{design.crazyRadius.toFixed(2)}</span>
          </label>
        )}

        <label className="lab-check-row">
          <input
            type="checkbox"
            checked={design.voidCenter}
            onChange={(e) => onChangeDesign({ ...design, voidCenter: e.target.checked })}
          />
          <span>Void Hollow Core (remove center tunnels)</span>
        </label>

        <label className="lab-check-row">
          <input
            type="checkbox"
            checked={design.monoMirror}
            onChange={(e) => onChangeDesign({ ...design, monoMirror: e.target.checked })}
          />
          <span>Mirror / Bump Mono-Color Finish</span>
        </label>
      </div>

      {compileError && (
        <div className="lab-xml-error" role="alert" style={{ marginTop: 8 }}>
          {compileError}
        </div>
      )}
    </div>
  );
};
