import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Edit3,
  Eye,
  GitBranch,
  Plus,
  RotateCcw,
  Users,
} from 'lucide-react';
import {
  BookCanonCodex,
  CodexCharacterNarrativeRole,
  CodexCharacterRecord,
  CodexRelationshipRecord,
} from '../../types/vn';
import { getRelationshipsForCharacter } from '../../services/bookCanonCodexService';

interface CodexRelationshipGraphProps {
  codex: BookCanonCodex;
  selectedCharacterId?: string | null;
  onSelectCharacter?: (characterId: string | null) => void;
  onInspectCharacterProfile: (characterId: string) => void;
  onEditRelationship: (relationship: CodexRelationshipRecord) => void;
  onCreateRelationshipForCharacter?: (characterId: string) => void;
}

const ROLE_COLORS: Record<CodexCharacterNarrativeRole, { fill: string; stroke: string; badge: string }> = {
  protagonist: { fill: '#4f46e5', stroke: '#a5b4fc', badge: 'text-indigo-200 bg-indigo-500/20 border-indigo-400/40' },
  deuteragonist: { fill: '#7c3aed', stroke: '#c4b5fd', badge: 'text-violet-200 bg-violet-500/20 border-violet-400/40' },
  antagonist: { fill: '#be123c', stroke: '#fda4af', badge: 'text-rose-200 bg-rose-500/20 border-rose-400/40' },
  mentor: { fill: '#d97706', stroke: '#fcd34d', badge: 'text-amber-200 bg-amber-500/20 border-amber-400/40' },
  ally: { fill: '#059669', stroke: '#6ee7b7', badge: 'text-emerald-200 bg-emerald-500/20 border-emerald-400/40' },
  rival: { fill: '#ea580c', stroke: '#fdba74', badge: 'text-orange-200 bg-orange-500/20 border-orange-400/40' },
  supporting: { fill: '#0284c7', stroke: '#7dd3fc', badge: 'text-sky-200 bg-sky-500/20 border-sky-400/40' },
  recurring: { fill: '#0d9488', stroke: '#5eead4', badge: 'text-teal-200 bg-teal-500/20 border-teal-400/40' },
  minor: { fill: '#475569', stroke: '#94a3b8', badge: 'text-slate-200 bg-slate-600/30 border-slate-500/40' },
  other: { fill: '#475569', stroke: '#94a3b8', badge: 'text-slate-200 bg-slate-600/30 border-slate-500/40' },
};

function getInitials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getEdgeColor(types: string[]): string {
  const joined = types.join(' ').toLowerCase();
  if (/romantic|love|crush|partner|spouse|unrequited/.test(joined)) return '#f472b6';
  if (/enemy|hostile|rival|nemesis/.test(joined)) return '#fb7185';
  if (/sibling|family|parent|kin/.test(joined)) return '#fbbf24';
  if (/mentor|protégé|teacher/.test(joined)) return '#a78bfa';
  if (/friend|ally|confidant|protector/.test(joined)) return '#34d399';
  return '#60a5fa';
}

export const CodexRelationshipGraph: React.FC<CodexRelationshipGraphProps> = ({
  codex,
  selectedCharacterId,
  onSelectCharacter,
  onInspectCharacterProfile,
  onEditRelationship,
  onCreateRelationshipForCharacter,
}) => {
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(
    selectedCharacterId || null
  );
  const [selectedRelId, setSelectedRelId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>('all');

  const focusedCharId = selectedCharacterId !== undefined ? selectedCharacterId : internalSelectedId;
  const setFocusedCharId = (id: string | null) => {
    setInternalSelectedId(id);
    onSelectCharacter?.(id);
  };

  const allTypes = useMemo(() => {
    const s = new Set<string>();
    for (const r of codex.relationships) {
      for (const t of r.relationshipTypes) s.add(t);
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [codex.relationships]);

  const visibleRelationships = useMemo(() => {
    if (typeFilter === 'all') return codex.relationships;
    return codex.relationships.filter((r) =>
      r.relationshipTypes.some((t) => t.toLowerCase() === typeFilter.toLowerCase())
    );
  }, [codex.relationships, typeFilter]);

  const charById = useMemo(
    () => new Map(codex.characters.map((c) => [c.id, c])),
    [codex.characters]
  );

  // Compute clean radial layout (with protagonist/most-connected centered if >= 5 nodes)
  const layout = useMemo(() => {
    const width = 680;
    const height = 460;
    const cx = width / 2;
    const cy = height / 2;
    const chars = codex.characters;
    const connectionCount = new Map<string, number>();
    for (const c of chars) connectionCount.set(c.id, 0);
    for (const r of visibleRelationships) {
      connectionCount.set(r.characterAId, (connectionCount.get(r.characterAId) || 0) + 1);
      connectionCount.set(r.characterBId, (connectionCount.get(r.characterBId) || 0) + 1);
    }

    const sorted = [...chars].sort((a, b) => {
      if (a.narrativeRole === 'protagonist' && b.narrativeRole !== 'protagonist') return -1;
      if (b.narrativeRole === 'protagonist' && a.narrativeRole !== 'protagonist') return 1;
      return (connectionCount.get(b.id) || 0) - (connectionCount.get(a.id) || 0);
    });

    const positions = new Map<string, { x: number; y: number; count: number }>();
    if (sorted.length === 1) {
      positions.set(sorted[0].id, { x: cx, y: cy, count: connectionCount.get(sorted[0].id) || 0 });
    } else if (sorted.length <= 4) {
      const rx = 185;
      const ry = 140;
      sorted.forEach((c, idx) => {
        const angle = (idx / sorted.length) * Math.PI * 2 - Math.PI / 2;
        positions.set(c.id, {
          x: cx + Math.cos(angle) * rx,
          y: cy + Math.sin(angle) * ry,
          count: connectionCount.get(c.id) || 0,
        });
      });
    } else {
      // Place center hub + outer ring(s) for clean legibility
      const hub = sorted[0];
      positions.set(hub.id, { x: cx, y: cy, count: connectionCount.get(hub.id) || 0 });
      const rest = sorted.slice(1);
      const rx = Math.min(255, 190 + rest.length * 6);
      const ry = Math.min(180, 145 + rest.length * 4);
      rest.forEach((c, idx) => {
        const angle = (idx / rest.length) * Math.PI * 2 - Math.PI / 2;
        positions.set(c.id, {
          x: cx + Math.cos(angle) * rx,
          y: cy + Math.sin(angle) * ry,
          count: connectionCount.get(c.id) || 0,
        });
      });
    }

    return { width, height, positions };
  }, [codex.characters, visibleRelationships]);

  const connectedCharIds = useMemo(() => {
    const s = new Set<string>();
    if (!focusedCharId) return s;
    s.add(focusedCharId);
    for (const r of visibleRelationships) {
      if (r.characterAId === focusedCharId) s.add(r.characterBId);
      if (r.characterBId === focusedCharId) s.add(r.characterAId);
    }
    return s;
  }, [focusedCharId, visibleRelationships]);

  const focusedCharacter: CodexCharacterRecord | undefined = focusedCharId
    ? charById.get(focusedCharId)
    : undefined;
  const focusedConnections = useMemo(() => {
    if (!focusedCharId) return [];
    return getRelationshipsForCharacter(codex, focusedCharId);
  }, [codex, focusedCharId]);

  const selectedRelationship = selectedRelId
    ? codex.relationships.find((r) => r.id === selectedRelId)
    : undefined;

  if (codex.characters.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center space-y-2">
        <GitBranch className="w-8 h-8 text-slate-500 mx-auto" />
        <p className="text-sm font-medium text-slate-300">No characters in the Codex yet</p>
        <p className="text-xs text-slate-400">
          Add characters in the Characters tab or migrate existing book data to visualize their relationship network.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Interactive SVG Graph Canvas */}
      <div className="lg:col-span-7 xl:col-span-8 rounded-xl border border-slate-800 bg-slate-950/90 flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-slate-900/60">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-amber-400" />
            <span className="text-xs font-semibold text-slate-200">
              Interactive Relationship Network
            </span>
            <span className="text-[11px] text-slate-400">
              ({codex.characters.length} characters · {visibleRelationships.length} links)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-amber-500/60"
            >
              <option value="all">All Relationship Types</option>
              {allTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {(focusedCharId || selectedRelId) && (
              <button
                type="button"
                onClick={() => {
                  setFocusedCharId(null);
                  setSelectedRelId(null);
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Focus
              </button>
            )}
          </div>
        </div>

        <div className="relative flex-1 min-h-[380px] flex items-center justify-center p-2">
          <svg
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="w-full h-full max-h-[460px] select-none"
            role="img"
            aria-label="Character relationship graph"
          >
            <defs>
              <radialGradient id="codexGraphGlow" cx="50%" cy="50%" r="55%">
                <stop offset="0%" stopColor="#1e293b" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#020617" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect width={layout.width} height={layout.height} fill="url(#codexGraphGlow)" />

            {/* Edges */}
            {visibleRelationships.map((rel) => {
              const posA = layout.positions.get(rel.characterAId);
              const posB = layout.positions.get(rel.characterBId);
              if (!posA || !posB) return null;

              const isFocusedEdge =
                focusedCharId
                  ? rel.characterAId === focusedCharId || rel.characterBId === focusedCharId
                  : selectedRelId === rel.id;
              const isDimmed = Boolean(focusedCharId && !isFocusedEdge);
              const strokeColor = getEdgeColor(rel.relationshipTypes);
              const isAsymmetric = Boolean(
                rel.perspectiveAtoB &&
                  rel.perspectiveBtoA &&
                  rel.perspectiveAtoB.trim().toLowerCase() !==
                    rel.perspectiveBtoA.trim().toLowerCase()
              );

              const midX = (posA.x + posB.x) / 2;
              const midY = (posA.y + posB.y) / 2;
              const label =
                rel.relationshipTypes.slice(0, 2).join(' / ') +
                (rel.relationshipTypes.length > 2 ? ` +${rel.relationshipTypes.length - 2}` : '');

              return (
                <g
                  key={rel.id}
                  className="cursor-pointer transition-opacity"
                  opacity={isDimmed ? 0.16 : isFocusedEdge ? 1 : 0.78}
                  onClick={() => {
                    setSelectedRelId(rel.id);
                  }}
                >
                  <line
                    x1={posA.x}
                    y1={posA.y}
                    x2={posB.x}
                    y2={posB.y}
                    stroke={strokeColor}
                    strokeWidth={isFocusedEdge || selectedRelId === rel.id ? 3 : 1.75}
                    strokeDasharray={isAsymmetric ? '6 3' : undefined}
                  />
                  {/* Edge label pill */}
                  <g transform={`translate(${midX}, ${midY})`}>
                    <rect
                      x={-Math.min(72, Math.max(36, label.length * 3.5))}
                      y={-10}
                      width={Math.min(144, Math.max(72, label.length * 7))}
                      height={19}
                      rx={6}
                      fill="#0f172a"
                      stroke={selectedRelId === rel.id ? '#f59e0b' : strokeColor}
                      strokeOpacity={isFocusedEdge ? 0.9 : 0.45}
                      strokeWidth={1}
                    />
                    <text
                      textAnchor="middle"
                      y={3}
                      fill="#e2e8f0"
                      fontSize={9.5}
                      fontWeight={600}
                    >
                      {label.length > 21 ? `${label.slice(0, 19)}…` : label}
                    </text>
                  </g>
                </g>
              );
            })}

            {/* Character Nodes */}
            {codex.characters.map((char) => {
              const pos = layout.positions.get(char.id);
              if (!pos) return null;
              const palette = ROLE_COLORS[char.narrativeRole] || ROLE_COLORS.supporting;
              const isSelected = focusedCharId === char.id;
              const isConnected = connectedCharIds.has(char.id);
              const isDimmed = Boolean(focusedCharId && !isConnected);
              const radius = isSelected ? 28 : char.narrativeRole === 'protagonist' ? 25 : 21;

              return (
                <g
                  key={char.id}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  className="cursor-pointer transition-opacity"
                  opacity={isDimmed ? 0.24 : 1}
                  onClick={() => {
                    setSelectedRelId(null);
                    setFocusedCharId(isSelected ? null : char.id);
                  }}
                >
                  {isSelected && (
                    <circle
                      r={radius + 7}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      strokeDasharray="4 3"
                    />
                  )}
                  <circle
                    r={radius}
                    fill={palette.fill}
                    stroke={isSelected ? '#fbbf24' : palette.stroke}
                    strokeWidth={isSelected ? 3 : 2}
                  />
                  <text
                    textAnchor="middle"
                    y={4}
                    fill="#ffffff"
                    fontSize={11}
                    fontWeight={700}
                  >
                    {getInitials(char.name)}
                  </text>
                  {/* Connection count badge */}
                  {pos.count > 0 && (
                    <g transform={`translate(${radius - 4}, ${-radius + 4})`}>
                      <circle r={8.5} fill="#0f172a" stroke="#f59e0b" strokeWidth={1.2} />
                      <text textAnchor="middle" y={3} fill="#fcd34d" fontSize={8.5} fontWeight={700}>
                        {pos.count}
                      </text>
                    </g>
                  )}
                  {/* Character Name label */}
                  <text
                    textAnchor="middle"
                    y={radius + 15}
                    fill={isSelected ? '#fef3c7' : '#e2e8f0'}
                    fontSize={11}
                    fontWeight={isSelected ? 700 : 600}
                  >
                    {char.name.length > 22 ? `${char.name.slice(0, 20)}…` : char.name}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="px-4 py-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 bg-slate-900/40">
          <span>Click any character node to inspect connections · Click any edge to inspect the link</span>
          <span className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="w-4 h-0.5 bg-slate-400 inline-block" /> Shared
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-4 h-0.5 border-b border-dashed border-pink-400 inline-block" /> Asymmetric
            </span>
          </span>
        </div>
      </div>

      {/* Focused Node / Relationship Inspector */}
      <div className="lg:col-span-5 xl:col-span-4 rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col gap-3 max-h-[520px] overflow-y-auto">
        {focusedCharacter ? (
          <>
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-100">{focusedCharacter.name}</h4>
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  <span
                    className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border ${
                      (ROLE_COLORS[focusedCharacter.narrativeRole] || ROLE_COLORS.supporting).badge
                    }`}
                  >
                    {focusedCharacter.narrativeRole}
                  </span>
                  {focusedCharacter.affiliations.slice(0, 2).map((a) => (
                    <span
                      key={a}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700"
                    >
                      {a}
                    </span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onInspectCharacterProfile(focusedCharacter.id)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-medium transition-colors shrink-0"
              >
                <Eye className="w-3.5 h-3.5" />
                Full Profile
              </button>
            </div>

            {focusedCharacter.corePersonality && (
              <p className="text-xs text-slate-300 leading-relaxed">
                <span className="text-slate-400 font-semibold">Core Personality: </span>
                {focusedCharacter.corePersonality}
              </p>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Connected Relationships ({focusedConnections.length})
              </span>
              {onCreateRelationshipForCharacter && (
                <button
                  type="button"
                  onClick={() => onCreateRelationshipForCharacter(focusedCharacter.id)}
                  className="inline-flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200 font-medium"
                >
                  <Plus className="w-3 h-3" /> Add Link
                </button>
              )}
            </div>

            {focusedConnections.length === 0 ? (
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
                No canonical relationships recorded for {focusedCharacter.name} yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {focusedConnections.map((conn) => (
                  <div
                    key={conn.relationship.id}
                    className="rounded-lg border border-slate-800 bg-slate-950/75 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setFocusedCharId(conn.otherCharacter.id)}
                        className="text-xs font-semibold text-amber-200 hover:text-amber-100 flex items-center gap-1 text-left"
                      >
                        {conn.otherCharacter.name}
                        <ArrowRight className="w-3 h-3 text-slate-500" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditRelationship(conn.relationship)}
                        className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {conn.relationship.relationshipTypes.map((t) => (
                        <span
                          key={t}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-200"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                    {conn.perspectiveFromThis && (
                      <div className="text-[11px] text-slate-300 bg-slate-900/90 rounded p-2 border border-slate-800">
                        <span className="font-semibold text-sky-300">
                          {focusedCharacter.name} → {conn.otherCharacter.name}:{' '}
                        </span>
                        {conn.perspectiveFromThis}
                      </div>
                    )}
                    {conn.perspectiveFromOther && (
                      <div className="text-[11px] text-slate-300 bg-slate-900/90 rounded p-2 border border-slate-800">
                        <span className="font-semibold text-rose-300">
                          {conn.otherCharacter.name} → {focusedCharacter.name}:{' '}
                        </span>
                        {conn.perspectiveFromOther}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : selectedRelationship ? (
          (() => {
            const charA = charById.get(selectedRelationship.characterAId);
            const charB = charById.get(selectedRelationship.characterBId);
            return (
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <div className="text-xs font-bold text-slate-100">
                      {charA?.name || 'Character A'} ↔ {charB?.name || 'Character B'}
                    </div>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {selectedRelationship.relationshipTypes.map((t) => (
                        <span
                          key={t}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-200"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEditRelationship(selectedRelationship)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                </div>
                {selectedRelationship.description && (
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {selectedRelationship.description}
                  </p>
                )}
                {selectedRelationship.perspectiveAtoB && (
                  <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 text-xs text-slate-300">
                    <div className="text-[11px] font-semibold text-sky-300 mb-0.5">
                      {charA?.name} → {charB?.name}
                    </div>
                    {selectedRelationship.perspectiveAtoB}
                  </div>
                )}
                {selectedRelationship.perspectiveBtoA && (
                  <div className="rounded-lg bg-slate-950/75 border border-slate-800 p-2.5 text-xs text-slate-300">
                    <div className="text-[11px] font-semibold text-rose-300 mb-0.5">
                      {charB?.name} → {charA?.name}
                    </div>
                    {selectedRelationship.perspectiveBtoA}
                  </div>
                )}
                <div className="flex gap-2 pt-1">
                  {charA && (
                    <button
                      type="button"
                      onClick={() => onInspectCharacterProfile(charA.id)}
                      className="flex-1 text-xs py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      Inspect {charA.name}
                    </button>
                  )}
                  {charB && (
                    <button
                      type="button"
                      onClick={() => onInspectCharacterProfile(charB.id)}
                      className="flex-1 text-xs py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      Inspect {charB.name}
                    </button>
                  )}
                </div>
              </div>
            );
          })()
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-4 space-y-2">
            <Users className="w-7 h-7 text-amber-400/70" />
            <p className="text-xs font-semibold text-slate-200">Select a Character or Link</p>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Click any character node in the graph to highlight all their relationships, inspect asymmetric perspectives, or jump directly to their full Codex profile.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
