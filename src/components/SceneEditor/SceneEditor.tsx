import React, { useState, useEffect } from 'react';
import {
  BackgroundAsset,
  CharacterAsset,
  SceneConfig,
  SceneCharacterPlacement,
  LightingMood,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { StageRenderer } from '../Stage/StageRenderer';
import {
  Save,
  Plus,
  Trash2,
  Sliders,
  Grid,
  Sun,
  Moon,
  Sunset,
  Sparkles,
  MessageSquare,
  Play,
  Copy,
  FolderOpen,
  Check,
  Eye,
} from 'lucide-react';

interface SceneEditorProps {
  backgrounds: BackgroundAsset[];
  characters: CharacterAsset[];
  savedScenes: SceneConfig[];
  onRefreshScenes: () => Promise<void>;
  onPlayScene?: (scene: SceneConfig) => void;
  initialScene?: SceneConfig | null;
}

export const SceneEditor: React.FC<SceneEditorProps> = ({
  backgrounds,
  characters,
  savedScenes,
  onRefreshScenes,
  onPlayScene,
  initialScene,
}) => {
  const [sceneId, setSceneId] = useState(initialScene?.id || `scene_${Date.now()}`);
  const [sceneName, setSceneName] = useState(initialScene?.name || 'New Custom Scene');
  const [selectedBgId, setSelectedBgId] = useState(
    initialScene?.backgroundId || backgrounds[0]?.id || ''
  );
  const [stagedCharacters, setStagedCharacters] = useState<SceneCharacterPlacement[]>(
    initialScene?.characters || [
      {
        characterId: characters[0]?.id || 'draco',
        expression: 'neutral',
        position: 'center',
        scale: 1.0,
        yOffset: 0,
        flipped: false,
        isSpeaking: true,
      },
    ]
  );
  const [lighting, setLighting] = useState<LightingMood>(initialScene?.lighting || 'day');
  const [dialogueSpeaker, setDialogueSpeaker] = useState(initialScene?.dialogue?.speaker || 'Narrator');
  const [dialogueText, setDialogueText] = useState(
    initialScene?.dialogue?.text || 'Enter a dialogue sample to preview the in-game dialogue box over this scene.'
  );

  const [selectedCharIndex, setSelectedCharIndex] = useState<number | null>(0);
  const [showGrid, setShowGrid] = useState(false);
  const [showDialogueBox, setShowDialogueBox] = useState(true);
  const [isSaved, setIsSaved] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Sync if initialScene changes externally
  useEffect(() => {
    if (initialScene) {
      setSceneId(initialScene.id);
      setSceneName(initialScene.name);
      setSelectedBgId(initialScene.backgroundId);
      setStagedCharacters(initialScene.characters || []);
      setLighting(initialScene.lighting || 'day');
      setDialogueSpeaker(initialScene.dialogue?.speaker || 'Narrator');
      setDialogueText(initialScene.dialogue?.text || '');
    }
  }, [initialScene]);

  const activeBg = backgrounds.find((b) => b.id === selectedBgId) || backgrounds[0];

  // Add character to stage
  const handleAddCharacter = (charId: string) => {
    const charDef = characters.find((c) => c.id === charId);
    if (!charDef) return;

    const availableExpr = Object.keys(charDef.expressions);
    const newPlacement: SceneCharacterPlacement = {
      characterId: charId,
      expression: charDef.defaultExpression || availableExpr[0] || 'neutral',
      position: stagedCharacters.length === 0 ? 'center' : stagedCharacters.length === 1 ? 'right' : 'left',
      scale: charDef.defaultScale || 1.0,
      yOffset: 0,
      flipped: false,
      isSpeaking: false,
    };

    setStagedCharacters([...stagedCharacters, newPlacement]);
    setSelectedCharIndex(stagedCharacters.length);
    setIsSaved(false);
  };

  // Remove character from stage
  const handleRemoveCharacter = (index: number) => {
    const updated = stagedCharacters.filter((_, i) => i !== index);
    setStagedCharacters(updated);
    if (selectedCharIndex === index) {
      setSelectedCharIndex(updated.length > 0 ? 0 : null);
    } else if (selectedCharIndex !== null && selectedCharIndex > index) {
      setSelectedCharIndex(selectedCharIndex - 1);
    }
    setIsSaved(false);
  };

  // Update placement property
  const handleUpdatePlacement = (index: number, updates: Partial<SceneCharacterPlacement>) => {
    const updated = [...stagedCharacters];
    updated[index] = { ...updated[index], ...updates };
    setStagedCharacters(updated);
    setIsSaved(false);
  };

  // Save scene configuration to IndexedDB
  const handleSaveScene = async () => {
    const cleanId = sceneId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const sceneConfig: SceneConfig = {
      id: cleanId,
      name: sceneName.trim() || 'Untitled Scene',
      backgroundId: selectedBgId,
      characters: stagedCharacters,
      lighting,
      dialogue: {
        speaker: dialogueSpeaker,
        text: dialogueText,
      },
      createdAt: initialScene?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };

    await assetRepository.saveScene(sceneConfig);
    await onRefreshScenes();
    setIsSaved(true);
    setStatusMessage(`Scene "${sceneConfig.name}" saved to library!`);
    setTimeout(() => setStatusMessage(null), 3000);
  };

  // Load a saved scene into editor
  const handleLoadSavedScene = (scene: SceneConfig) => {
    setSceneId(scene.id);
    setSceneName(scene.name);
    setSelectedBgId(scene.backgroundId);
    setStagedCharacters(scene.characters || []);
    setLighting(scene.lighting || 'day');
    setDialogueSpeaker(scene.dialogue?.speaker || 'Narrator');
    setDialogueText(scene.dialogue?.text || '');
    setSelectedCharIndex(0);
    setIsSaved(true);
    setStatusMessage(`Loaded "${scene.name}".`);
  };

  // Delete a saved scene
  const handleDeleteSavedScene = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Delete this saved scene configuration?')) return;
    await assetRepository.deleteScene(id);
    await onRefreshScenes();
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Top Toolbar */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 p-4 rounded-xl bg-slate-900/60 border border-slate-800">
        <div className="flex-1 w-full lg:w-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">Scene Name</label>
            <input
              type="text"
              value={sceneName}
              onChange={(e) => {
                setSceneName(e.target.value);
                setIsSaved(false);
              }}
              placeholder="e.g. Midnight Confrontation"
              className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-semibold"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Scene ID (referenced by engine)
            </label>
            <input
              type="text"
              value={sceneId}
              onChange={(e) => {
                setSceneId(e.target.value);
                setIsSaved(false);
              }}
              className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
            />
          </div>
        </div>

        {/* View Toggles & Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Lighting Mode Selector */}
          <div className="flex items-center bg-slate-800 rounded-lg p-1 border border-slate-700">
            {(['day', 'sunset', 'night', 'dungeon'] as LightingMood[]).map((mode) => (
              <button
                key={mode}
                onClick={() => setLighting(mode)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded capitalize cursor-pointer transition-colors ${
                  lighting === mode
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            onClick={() => setShowGrid(!showGrid)}
            className={`p-2 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer ${
              showGrid
                ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle Rule-of-Thirds Composition Grid"
          >
            <Grid className="w-4 h-4" />
          </button>

          <button
            onClick={() => setShowDialogueBox(!showDialogueBox)}
            className={`p-2 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer ${
              showDialogueBox
                ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle Dialogue Box Preview Overlay"
          >
            <MessageSquare className="w-4 h-4" />
          </button>

          <button
            onClick={handleSaveScene}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
          >
            {isSaved ? <Check className="w-4 h-4 text-emerald-950" /> : <Save className="w-4 h-4" />}
            {isSaved ? 'Saved' : 'Save Scene'}
          </button>

          {onPlayScene && (
            <button
              onClick={() => {
                onPlayScene({
                  id: sceneId,
                  name: sceneName,
                  backgroundId: selectedBgId,
                  characters: stagedCharacters,
                  lighting,
                  dialogue: { speaker: dialogueSpeaker, text: dialogueText },
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                });
              }}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
            >
              <Play className="w-4 h-4 fill-white" />
              Play in Story Mode
            </button>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="p-3 bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-xs rounded-lg flex items-center justify-between">
          <span>{statusMessage}</span>
          <button onClick={() => setStatusMessage(null)} className="font-bold ml-2">
            &times;
          </button>
        </div>
      )}

      {/* Main Viewport & Stage */}
      <div className="relative">
        <StageRenderer
          background={activeBg}
          backgroundId={selectedBgId}
          characters={stagedCharacters}
          allCharacters={characters}
          lighting={lighting}
          interactiveSelect={(idx) => setSelectedCharIndex(idx)}
          selectedCharIndex={selectedCharIndex}
          showGrid={showGrid}
        />

        {/* Optional Dialogue Box Overlay Preview */}
        {showDialogueBox && (
          <div className="absolute bottom-6 left-6 right-6 z-40 pointer-events-none">
            <div className="max-w-4xl mx-auto p-4 rounded-xl bg-slate-950/85 backdrop-blur-md border border-slate-700/80 shadow-2xl">
              <div className="inline-block px-3 py-1 rounded-md bg-amber-500/20 border border-amber-500/40 text-amber-300 font-serif font-bold text-xs uppercase tracking-wider mb-2">
                {dialogueSpeaker || 'Speaker Name'}
              </div>
              <p className="text-sm text-slate-200 leading-relaxed font-sans">
                {dialogueText || 'Dialogue text preview over the configured scene background and sprites...'}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Scene Controls & Staging Desk */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Background Selector & Staged Characters Controls (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {/* Background Selection Strip */}
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                1. Stage Background
              </h4>
              <span className="text-xs text-amber-400 font-mono">
                Asset ID: {selectedBgId}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {backgrounds.map((bg) => {
                const isSelected = bg.id === selectedBgId;
                return (
                  <button
                    key={bg.id}
                    onClick={() => {
                      setSelectedBgId(bg.id);
                      setIsSaved(false);
                    }}
                    className={`rounded-lg border p-2 text-left transition-all cursor-pointer flex flex-col justify-between ${
                      isSelected
                        ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-200 truncate">{bg.name}</p>
                    <p className="text-[10px] text-amber-400/80 font-mono mt-0.5 truncate">
                      {bg.id}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Staged Characters Editor */}
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                2. Staged Characters ({stagedCharacters.length})
              </h4>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">Add to Stage:</span>
                <select
                  onChange={(e) => {
                    if (e.target.value) {
                      handleAddCharacter(e.target.value);
                      e.target.value = '';
                    }
                  }}
                  className="px-2.5 py-1 bg-slate-800 border border-slate-700 rounded-lg text-xs text-amber-400 font-medium"
                >
                  <option value="">+ Choose Character...</option>
                  {characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.id})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {stagedCharacters.length === 0 ? (
              <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center text-xs text-slate-400">
                No characters on stage. Select a character from the dropdown above to place them in the scene.
              </div>
            ) : (
              <div className="space-y-3">
                {stagedCharacters.map((placement, index) => {
                  const charDef = characters.find((c) => c.id === placement.characterId);
                  const isSelected = selectedCharIndex === index;
                  const availableExpressions = charDef ? Object.keys(charDef.expressions) : [];

                  return (
                    <div
                      key={`${placement.characterId}_${index}`}
                      onClick={() => setSelectedCharIndex(index)}
                      className={`p-3.5 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'border-amber-400 bg-slate-900 shadow-md ring-1 ring-amber-400/40'
                          : 'border-slate-800 bg-slate-950/40 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 text-xs flex items-center justify-center font-bold">
                            {index + 1}
                          </span>
                          <span className="text-sm font-semibold text-slate-200">
                            {charDef?.name || placement.characterId}
                          </span>
                          <code className="text-[10px] text-slate-400 font-mono bg-black/40 px-1.5 py-0.5 rounded">
                            {placement.characterId}
                          </code>
                        </div>

                        <div className="flex items-center gap-2">
                          {/* Speaking Spotlight Toggle */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleUpdatePlacement(index, { isSpeaking: !placement.isSpeaking });
                            }}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                              placement.isSpeaking
                                ? 'bg-amber-500 text-slate-950 font-bold'
                                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {placement.isSpeaking ? 'Speaking Focus' : 'Background'}
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveCharacter(index);
                            }}
                            className="p-1 text-slate-500 hover:text-red-400"
                            title="Remove from stage"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Controls Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                        {/* Expression Selector */}
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Expression</label>
                          <select
                            value={placement.expression}
                            onChange={(e) => handleUpdatePlacement(index, { expression: e.target.value })}
                            className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-slate-200 text-xs"
                          >
                            {availableExpressions.map((expr) => (
                              <option key={expr} value={expr}>
                                {expr}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Stage Position */}
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Position</label>
                          <select
                            value={placement.position}
                            onChange={(e) =>
                              handleUpdatePlacement(index, { position: e.target.value as any })
                            }
                            className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-slate-200 text-xs"
                          >
                            <option value="left">Left (22%)</option>
                            <option value="center">Center (50%)</option>
                            <option value="right">Right (78%)</option>
                            <option value="custom">Custom X%</option>
                          </select>
                        </div>

                        {/* Scale Slider */}
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1 flex items-center justify-between">
                            <span>Scale</span>
                            <span className="font-mono text-amber-400">
                              {(placement.scale ?? 1.0).toFixed(2)}x
                            </span>
                          </label>
                          <input
                            type="range"
                            min="0.6"
                            max="1.4"
                            step="0.05"
                            value={placement.scale ?? 1.0}
                            onChange={(e) =>
                              handleUpdatePlacement(index, { scale: parseFloat(e.target.value) })
                            }
                            className="w-full accent-amber-500"
                          />
                        </div>

                        {/* Flip Horizontal & Offset */}
                        <div className="flex items-center justify-between pt-3">
                          <label className="flex items-center gap-1.5 text-slate-300 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(placement.flipped)}
                              onChange={(e) =>
                                handleUpdatePlacement(index, { flipped: e.target.checked })
                              }
                              className="accent-amber-500 rounded"
                            />
                            Flip Face
                          </label>
                        </div>
                      </div>

                      {/* Custom X Slider if custom position */}
                      {placement.position === 'custom' && (
                        <div className="mt-2 pt-2 border-t border-slate-800 flex items-center gap-3">
                          <span className="text-[11px] text-slate-400 shrink-0">Custom X:</span>
                          <input
                            type="range"
                            min="5"
                            max="95"
                            value={placement.customX ?? 50}
                            onChange={(e) =>
                              handleUpdatePlacement(index, { customX: parseInt(e.target.value, 10) })
                            }
                            className="w-full accent-amber-500"
                          />
                          <span className="text-xs font-mono text-amber-400 shrink-0">
                            {placement.customX ?? 50}%
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Dialogue Box Text Preview Controls */}
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3">
            <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
              3. Dialogue Overlay Preview
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Speaker Name</label>
                <input
                  type="text"
                  value={dialogueSpeaker}
                  onChange={(e) => setDialogueSpeaker(e.target.value)}
                  placeholder="e.g. Draco"
                  className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-serif font-bold"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-400 mb-1">Dialogue Text</label>
                <input
                  type="text"
                  value={dialogueText}
                  onChange={(e) => setDialogueText(e.target.value)}
                  placeholder="Type spoken line..."
                  className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: Saved Scenes Gallery Drawer (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-amber-400" />
                Saved Scenes ({savedScenes.length})
              </h4>
              <button
                onClick={() => {
                  setSceneId(`scene_${Date.now()}`);
                  setSceneName('New Unsaved Scene');
                  setIsSaved(false);
                }}
                className="text-xs text-amber-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New
              </button>
            </div>

            <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
              {savedScenes.length === 0 ? (
                <p className="text-xs text-slate-400 p-4 text-center">
                  No saved scenes yet. Click &quot;Save Scene&quot; to preserve your layout.
                </p>
              ) : (
                savedScenes.map((scene) => {
                  const isCurrent = scene.id === sceneId;
                  const bg = backgrounds.find((b) => b.id === scene.backgroundId);

                  return (
                    <div
                      key={scene.id}
                      onClick={() => handleLoadSavedScene(scene)}
                      className={`p-3 rounded-xl border transition-all cursor-pointer flex flex-col justify-between ${
                        isCurrent
                          ? 'border-amber-400 bg-amber-500/10 ring-1 ring-amber-400'
                          : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="text-xs font-semibold text-slate-200">{scene.name}</p>
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            Bg: <code className="text-amber-300 font-mono">{scene.backgroundId}</code> ·{' '}
                            {scene.characters?.length || 0} characters
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          {onPlayScene && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onPlayScene(scene);
                              }}
                              className="p-1 text-slate-400 hover:text-emerald-400"
                              title="Play scene"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={(e) => handleDeleteSavedScene(scene.id, e)}
                            className="p-1 text-slate-400 hover:text-red-400"
                            title="Delete scene"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
