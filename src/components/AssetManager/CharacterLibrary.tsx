import React, { useState, useRef, useEffect } from 'react';
import {
  CharacterAsset,
  BackgroundAsset,
  BookRecord,
  AgeProgressionPolicy,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { resolveCharacterAsset, normalizeAssetSlug } from '../../services/assetMatcher';
import {
  advanceCharacterAge,
  applyCharacterAgePolicyDecision,
  deleteCharacterAgeExpression,
  formatAgeAppearanceNotification,
  getAgeAppearanceEntries,
  getSortedAppearanceAges,
  hasPendingAgeAppearanceNotification,
  parseNumericAge,
  resolveCharacterSpriteForStage,
  saveCharacterAgeAppearance,
} from '../../services/characterAgeService';
import { CharacterAppearanceModal } from './CharacterAppearanceModal';
import { FallbackSprite } from '../common/FallbackSprite';
import {
  DEFAULT_CHARACTER_POSITION,
  DEFAULT_CHARACTER_SCALE,
  DEFAULT_CHARACTER_Y,
  getPositionPresetX,
} from '../../services/stagePositioning';
import {
  User,
  Plus,
  Upload,
  Trash2,
  RefreshCw,
  Sliders,
  Check,
  Smile,
  Layers,
  Sparkles,
  Eye,
  AlertCircle,
  Edit3,
  Globe,
  Lock,
  Clock,
  Calendar,
  History,
  Shirt,
} from 'lucide-react';

interface CharacterLibraryProps {
  characters: CharacterAsset[];
  backgrounds: BackgroundAsset[];
  activeBook?: BookRecord | null;
  onRefresh: () => Promise<void>;
  onSelectCharacterForScene?: (char: CharacterAsset) => void;
}

const COMMON_EXPRESSIONS = [
  'neutral',
  'happy',
  'sad',
  'angry',
  'surprised',
  'uncertain',
  'affectionate',
];

export const CharacterLibrary: React.FC<CharacterLibraryProps> = ({
  characters,
  backgrounds,
  activeBook,
  onRefresh,
  onSelectCharacterForScene,
}) => {
  const [selectedCharId, setSelectedCharId] = useState<string>(
    characters[0]?.id || ''
  );
  const [previewExpression, setPreviewExpression] = useState<string>('neutral');
  const [sampleBgId, setSampleBgId] = useState<string>(
    backgrounds[0]?.id || ''
  );
  const [spriteUrls, setSpriteUrls] = useState<Record<string, string>>({});
  const [bgUrls, setBgUrls] = useState<Record<string, string>>({});

  // Modals & form state
  const [isCharModalOpen, setIsCharModalOpen] = useState(false);
  const [charModalMode, setCharModalMode] = useState<'create' | 'edit'>('create');
  const [isExprModalOpen, setIsExprModalOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Character Profile Form (Create / Edit)
  const [newCharId, setNewCharId] = useState('');
  const [newCharName, setNewCharName] = useState('');
  const [newCharDescription, setNewCharDescription] = useState('');
  const [newCharAliases, setNewCharAliases] = useState('');
  const [newCharRole, setNewCharRole] = useState('');
  const [newCharAge, setNewCharAge] = useState('');
  const [newCharBirthYear, setNewCharBirthYear] = useState('');
  const [newCharBirthDate, setNewCharBirthDate] = useState('');
  const [newCharAgePolicy, setNewCharAgePolicy] =
    useState<AgeProgressionPolicy>('require_new');
  const [newCharAppearance, setNewCharAppearance] = useState('');
  const [newCharIsShared, setNewCharIsShared] = useState(true);
  const [newCharTags, setNewCharTags] = useState('');
  const [newCharDefaultPos, setNewCharDefaultPos] = useState<'left' | 'center' | 'right'>(
    DEFAULT_CHARACTER_POSITION
  );
  const [newCharScale, setNewCharScale] = useState(DEFAULT_CHARACTER_SCALE);

  // Age-based appearance tabs & modal state
  const [selectedViewAge, setSelectedViewAge] = useState<number | 'base'>('base');
  const [appearanceModalState, setAppearanceModalState] = useState<{
    char: CharacterAsset;
    targetAge?: number;
  } | null>(null);
  const [quickAgeInput, setQuickAgeInput] = useState<string>('');
  const [showAppearanceHistory, setShowAppearanceHistory] = useState(false);

  // New Expression Form
  const [targetCharIdForExpr, setTargetCharIdForExpr] = useState('');
  const [targetExprAge, setTargetExprAge] = useState<number | null>(null);
  const [exprSlug, setExprSlug] = useState('neutral');
  const [exprLabel, setExprLabel] = useState('Neutral');
  const [pendingSpriteBlob, setPendingSpriteBlob] = useState<Blob | null>(null);
  const [pendingSpritePreviewUrl, setPendingSpritePreviewUrl] = useState<string | null>(null);

  // Replace sprite state
  const [replacingExprKey, setReplacingExprKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);

  const activeChar = characters.find((c) => c.id === selectedCharId) || characters[0];

  // Auto-sync preview expression & active age tab when character changes
  useEffect(() => {
    if (!activeChar) return;
    const sortedAges = getSortedAppearanceAges(activeChar);
    const activeNumAge =
      typeof activeChar.currentAge === 'number'
        ? activeChar.currentAge
        : parseNumericAge(activeChar.age);
    if (sortedAges.length > 0) {
      if (
        typeof selectedViewAge === 'number' &&
        activeChar.ageAppearances?.[String(selectedViewAge)]
      ) {
        // keep user's chosen age tab
      } else if (
        activeChar.currentAppearanceAge !== undefined &&
        activeChar.ageAppearances?.[String(activeChar.currentAppearanceAge)]
      ) {
        setSelectedViewAge(activeChar.currentAppearanceAge);
      } else if (
        activeNumAge !== undefined &&
        activeChar.ageAppearances?.[String(activeNumAge)]
      ) {
        setSelectedViewAge(activeNumAge);
      } else {
        setSelectedViewAge(sortedAges[sortedAges.length - 1]);
      }
    } else {
      setSelectedViewAge('base');
    }

    setQuickAgeInput(activeNumAge !== undefined ? String(activeNumAge) : '');

    if (!activeChar.expressions[previewExpression]) {
      setPreviewExpression(
        activeChar.defaultExpression ||
          Object.keys(activeChar.expressions)[0] ||
          'neutral'
      );
    }
  }, [activeChar?.id]);

  // Load all sprite URLs for all characters (base, ageAppearances, outfits, and history)
  useEffect(() => {
    let isMounted = true;
    const loadUrls = async () => {
      const urls: Record<string, string> = {};
      const blobUrlMemo = new Map<string, string>();
      const resolveBlob = async (blobId: string): Promise<string | null> => {
        if (!blobId) return null;
        if (blobUrlMemo.has(blobId)) return blobUrlMemo.get(blobId)!;
        const url = await assetRepository.getBlobUrl(blobId);
        if (url) blobUrlMemo.set(blobId, url);
        return url;
      };

      for (const char of characters) {
        for (const [exprKey, expr] of Object.entries(char.expressions || {})) {
          const url = await resolveBlob(expr.blobId);
          if (url) urls[`${char.id}_${exprKey}`] = url;
        }
        for (const [ageKey, entry] of Object.entries(char.ageAppearances || {})) {
          for (const [exprKey, expr] of Object.entries(entry.expressions || {})) {
            const url = await resolveBlob(expr.blobId);
            if (url) urls[`${char.id}_age_${ageKey}_${exprKey}`] = url;
          }
          for (const [outfitId, outfit] of Object.entries(entry.outfits || {})) {
            for (const [exprKey, expr] of Object.entries(outfit.expressions || {})) {
              const url = await resolveBlob(expr.blobId);
              if (url) urls[`${char.id}_age_${ageKey}_outfit_${outfitId}_${exprKey}`] = url;
            }
          }
        }
        for (const hist of char.appearanceHistory || []) {
          for (const [exprKey, expr] of Object.entries(hist.expressionsSnapshot || {})) {
            const url = await resolveBlob(expr.blobId);
            if (url) urls[`${char.id}_hist_${hist.id}_${exprKey}`] = url;
          }
        }
      }
      if (isMounted) setSpriteUrls(urls);
    };
    loadUrls();
    return () => {
      isMounted = false;
    };
  }, [characters]);

  // Load sample background URLs
  useEffect(() => {
    let isMounted = true;
    const loadBgs = async () => {
      const urls: Record<string, string> = {};
      for (const bg of backgrounds) {
        if (bg.blobId) {
          const url = await assetRepository.getBlobUrl(bg.blobId);
          if (url) urls[bg.id] = url;
        }
      }
      if (isMounted) setBgUrls(urls);
    };
    loadBgs();
    return () => {
      isMounted = false;
    };
  }, [backgrounds]);

  // Cleanup pending preview URL
  useEffect(() => {
    return () => {
      if (pendingSpritePreviewUrl) URL.revokeObjectURL(pendingSpritePreviewUrl);
    };
  }, [pendingSpritePreviewUrl]);

  // Handle character create / edit
  const handleSaveCharacter = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = normalizeAssetSlug(newCharId.trim());
    if (!cleanId) {
      setErrorMessage('Character ID is required.');
      return;
    }
    if (!newCharName.trim()) {
      setErrorMessage('Character name is required.');
      return;
    }
    if (charModalMode === 'create') {
      const existingMatch = resolveCharacterAsset(cleanId, newCharName.trim(), characters);
      if (existingMatch && (existingMatch.isShared !== false || existingMatch.bookId === activeBook?.id)) {
        setErrorMessage(`Character "${existingMatch.name}" (${existingMatch.id}) is already registered or matches an existing alias.`);
        return;
      }
    }

    const existing = characters.find((c) => c.id === cleanId);
    const parsedAliases = Array.from(
      new Set(
        newCharAliases
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean)
      )
    );

    try {
      const now = Date.now();
      const parsedNewAge = parseNumericAge(newCharAge.trim());
      const parsedBirthYear =
        newCharBirthYear.trim() !== '' && Number.isFinite(Number(newCharBirthYear.trim()))
          ? Math.floor(Number(newCharBirthYear.trim()))
          : undefined;

      const positionChanged =
        Boolean(existing) && existing?.defaultPosition !== newCharDefaultPos;
      const scaleChanged =
        Boolean(existing) && Math.abs((existing?.defaultScale ?? 1.0) - newCharScale) > 0.005;

      let baseChar: CharacterAsset = {
        ...(existing || ({} as any)),
        id: cleanId,
        name: newCharName.trim(),
        expressions: existing?.expressions || {},
        defaultExpression: existing?.defaultExpression || 'neutral',
        aliases: parsedAliases,
        role: newCharRole.trim() || undefined,
        age: newCharAge.trim() || undefined,
        birthYear: parsedBirthYear,
        birthDate: newCharBirthDate.trim() || undefined,
        ageProgressionPolicy: newCharAgePolicy,
        appearance: newCharAppearance.trim() || undefined,
        description: newCharDescription.trim(),
        tags: newCharTags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
        defaultScale: newCharScale,
        defaultPosition: newCharDefaultPos,
        defaultStaging: !existing
          ? {
              x: getPositionPresetX(newCharDefaultPos),
              y: DEFAULT_CHARACTER_Y,
              scale: newCharScale,
              flipped: false,
              expression: 'neutral',
              updatedAt: now,
            }
          : existing.defaultStaging
          ? {
              ...existing.defaultStaging,
              x: positionChanged
                ? getPositionPresetX(newCharDefaultPos)
                : existing.defaultStaging.x,
              scale: scaleChanged ? newCharScale : existing.defaultStaging.scale,
              updatedAt: positionChanged || scaleChanged ? now : existing.defaultStaging.updatedAt,
            }
          : undefined,
        bookId: newCharIsShared ? undefined : (existing?.bookId || activeBook?.id),
        isShared: newCharIsShared,
        initializationStatus: existing?.initializationStatus || 'initialized',
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };

      if (parsedNewAge !== undefined) {
        if (existing && typeof existing.currentAge === 'number' && existing.currentAge !== parsedNewAge) {
          baseChar = advanceCharacterAge(baseChar, parsedNewAge, {
            policyOverride: newCharAgePolicy,
          });
        } else if (baseChar.currentAge === undefined) {
          baseChar.currentAge = parsedNewAge;
        }
      } else if (newCharAge.trim() === '') {
        baseChar.currentAge = undefined;
      }

      await assetRepository.saveCharacter(baseChar);
      await onRefresh();
      setSelectedCharId(cleanId);
      setIsCharModalOpen(false);
      setStatusMessage(
        charModalMode === 'create'
          ? `Character "${cleanId}" created. You can now upload sprite expressions.`
          : `Character "${cleanId}" profile updated.`
      );
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to save character');
    }
  };

  // Handle expression upload file selection
  const handleSpriteFile = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const valid = ['image/png', 'image/webp', 'image/jpeg', 'image/svg+xml'];
    if (!valid.includes(file.type)) {
      setErrorMessage('Please upload a PNG, WebP, JPG, or SVG file.');
      return;
    }
    setErrorMessage(null);
    setPendingSpriteBlob(file);
    if (pendingSpritePreviewUrl) URL.revokeObjectURL(pendingSpritePreviewUrl);
    setPendingSpritePreviewUrl(URL.createObjectURL(file));

    // Guess expression from filename if possible
    const nameWithoutExt = file.name.substring(0, file.name.lastIndexOf('.')).toLowerCase();
    for (const expr of COMMON_EXPRESSIONS) {
      if (nameWithoutExt.includes(expr)) {
        setExprSlug(expr);
        setExprLabel(expr.charAt(0).toUpperCase() + expr.slice(1));
        break;
      }
    }
  };

  // Handle saving new expression (supports age-scoped upload when targetExprAge is set)
  const handleSaveExpression = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetCharIdForExpr || !pendingSpriteBlob) {
      setErrorMessage('Please select a character and an image file.');
      return;
    }
    const cleanSlug = exprSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    if (!cleanSlug) {
      setErrorMessage('Expression identifier is required.');
      return;
    }

    setIsUploading(true);
    setErrorMessage(null);

    try {
      if (targetExprAge !== null) {
        await saveCharacterAgeAppearance(targetCharIdForExpr, {
          age: targetExprAge,
          newSpriteUploads: [
            {
              slug: cleanSlug,
              label: exprLabel.trim() || cleanSlug,
              blob: pendingSpriteBlob,
            },
          ],
          makeActive: activeChar?.currentAge === targetExprAge,
        });
        setSelectedViewAge(targetExprAge);
      } else {
        await assetRepository.saveCharacterExpression(
          targetCharIdForExpr,
          cleanSlug,
          exprLabel.trim() || cleanSlug,
          pendingSpriteBlob
        );
      }
      await onRefresh();
      setIsExprModalOpen(false);
      setPendingSpriteBlob(null);
      setPendingSpritePreviewUrl(null);
      setPreviewExpression(cleanSlug);
      setStatusMessage(
        targetExprAge !== null
          ? `Expression "${cleanSlug}" uploaded for ${targetCharIdForExpr} (Age ${targetExprAge})!`
          : `Expression "${cleanSlug}" uploaded for ${targetCharIdForExpr}!`
      );
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to upload expression sprite');
    } finally {
      setIsUploading(false);
    }
  };

  // Handle replacing expression sprite image
  const handleReplaceSprite = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeChar || !replacingExprKey) return;
    const file = files[0];
    const valid = ['image/png', 'image/webp', 'image/jpeg', 'image/svg+xml'];
    if (!valid.includes(file.type)) {
      setErrorMessage('Please upload a PNG, WebP, JPG, or SVG file.');
      return;
    }

    setIsUploading(true);
    try {
      if (typeof selectedViewAge === 'number' && activeChar.ageAppearances?.[String(selectedViewAge)]) {
        const existingExpr =
          activeChar.ageAppearances[String(selectedViewAge)].expressions[replacingExprKey];
        await saveCharacterAgeAppearance(activeChar.id, {
          age: selectedViewAge,
          newSpriteUploads: [
            {
              slug: replacingExprKey,
              label: existingExpr?.label || replacingExprKey,
              blob: file,
            },
          ],
        });
      } else {
        const existingExpr = activeChar.expressions[replacingExprKey];
        await assetRepository.saveCharacterExpression(
          activeChar.id,
          replacingExprKey,
          existingExpr?.label || replacingExprKey,
          file
        );
      }
      await onRefresh();
      setStatusMessage(`Replaced image for expression "${replacingExprKey}"!`);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to replace expression image');
    } finally {
      setIsUploading(false);
      setReplacingExprKey(null);
    }
  };

  // Handle deleting expression (age-scoped if viewing a specific age tab)
  const handleDeleteExpression = async (charId: string, slug: string) => {
    if (typeof selectedViewAge === 'number' && activeChar?.ageAppearances?.[String(selectedViewAge)]) {
      await deleteCharacterAgeExpression(charId, selectedViewAge, slug);
    } else {
      await assetRepository.deleteCharacterExpression(charId, slug);
    }
    await onRefresh();
  };

  // Handle deleting character
  const handleDeleteCharacter = async (charId: string) => {
    await assetRepository.deleteCharacter(charId);
    await onRefresh();
    const remaining = characters.filter((c) => c.id !== charId);
    setSelectedCharId(remaining[0]?.id || '');
  };

  // Handle quick age advance or set age on active character
  const handleApplyQuickAge = async (newAge: number) => {
    if (!activeChar || !Number.isFinite(newAge) || newAge < 0) return;
    const aged = advanceCharacterAge(activeChar, newAge);
    await assetRepository.saveCharacter(aged);
    await onRefresh();
    setQuickAgeInput(String(newAge));
    setStatusMessage(
      `${activeChar.name} updated to Age ${newAge}.` +
        (aged.ageAppearances?.[String(newAge)]
          ? ` Switched to Age ${newAge} appearance.`
          : ` Policy: ${aged.ageProgressionPolicy || 'require_new'}.`)
    );
  };

  // Handle updating age progression policy on active character
  const handleChangeAgePolicy = async (policy: AgeProgressionPolicy) => {
    if (!activeChar) return;
    const updated: CharacterAsset = {
      ...activeChar,
      ageProgressionPolicy: policy,
      pendingAppearanceStatus:
        activeChar.pendingAppearanceAge !== undefined
          ? policy === 'keep_previous'
            ? 'keep_previous'
            : policy === 'ask'
            ? 'ask_user'
            : 'needs_initialization'
          : activeChar.pendingAppearanceStatus,
      updatedAt: Date.now(),
    };
    await assetRepository.saveCharacter(updated);
    await onRefresh();
    setStatusMessage(`Age progression policy set to "${policy}".`);
  };

  // Handle pending appearance policy decision
  const handlePendingAgeDecision = async (decision: 'keep_previous' | 'decide_later') => {
    if (!activeChar) return;
    const updated = applyCharacterAgePolicyDecision(activeChar, decision);
    await assetRepository.saveCharacter(updated);
    await onRefresh();
    setStatusMessage(
      decision === 'keep_previous'
        ? `${activeChar.name} will continue displaying their Age ${updated.currentAppearanceAge ?? 'previous'} sprite.`
        : `Deferred appearance update for ${activeChar.name}. Neutral silhouette will display until updated.`
    );
  };

  const sampleBg = backgrounds.find((b) => b.id === sampleBgId) || backgrounds[0];
  const sampleBgUrl = sampleBg ? bgUrls[sampleBg.id] : null;

  return (
    <div className="space-y-6">
      {/* Action Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-xl bg-slate-900/60 border border-slate-800">
        <div>
          <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <User className="w-5 h-5 text-amber-400" />
            Character Sprite Studio
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Register characters with multiple expressions and poses (transparent PNG/WebP or portrait JPG).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setCharModalMode('create');
              setNewCharId('');
              setNewCharName('');
              setNewCharDescription('');
              setNewCharAliases('');
              setNewCharRole('');
              setNewCharAge('');
              setNewCharBirthYear('');
              setNewCharBirthDate('');
              setNewCharAgePolicy('require_new');
              setNewCharAppearance('');
              setNewCharIsShared(!activeBook);
              setNewCharTags('');
              setNewCharDefaultPos(DEFAULT_CHARACTER_POSITION);
              setNewCharScale(DEFAULT_CHARACTER_SCALE);
              setIsCharModalOpen(true);
            }}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-amber-400" />
            Register Character
          </button>
          <button
            onClick={() => {
              if (activeChar) {
                setTargetCharIdForExpr(activeChar.id);
                setTargetExprAge(typeof selectedViewAge === 'number' ? selectedViewAge : null);
                setExprSlug('neutral');
                setExprLabel('Neutral');
                setPendingSpriteBlob(null);
                setPendingSpritePreviewUrl(null);
                setIsExprModalOpen(true);
              }
            }}
            className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Upload Sprite Expression
          </button>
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

      {errorMessage && (
        <div className="p-3 bg-red-950/60 border border-red-800/80 text-red-300 text-xs rounded-lg flex items-center justify-between">
          <span>{errorMessage}</span>
          <button onClick={() => setErrorMessage(null)} className="font-bold ml-2">
            &times;
          </button>
        </div>
      )}

      {/* Hidden file input for quick replace */}
      <input
        ref={replaceFileInputRef}
        type="file"
        accept="image/png,image/webp,image/jpeg,image/svg+xml"
        onChange={(e) => handleReplaceSprite(e.target.files)}
        className="hidden"
      />

      {/* Main Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Character Selector & Expressions Gallery (7 cols) */}
        <div className="lg:col-span-7 space-y-5">
          {/* Character Selector Tabs */}
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="text-xs font-medium text-slate-400 uppercase tracking-wider">
                Select Character
              </span>
              <span className="text-[11px] text-slate-500">
                {characters.length} Registered
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {characters.map((char) => {
                const isSelected = char.id === selectedCharId;
                const exprCount = Object.keys(char.expressions).length;
                return (
                  <button
                    key={char.id}
                    onClick={() => {
                      setSelectedCharId(char.id);
                      setPreviewExpression(char.defaultExpression || Object.keys(char.expressions)[0] || 'neutral');
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-medium transition-all flex items-center gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500 text-slate-950 shadow-md font-semibold'
                        : 'bg-slate-800/80 hover:bg-slate-800 text-slate-300 border border-slate-700/60'
                    }`}
                  >
                    <span>{char.name}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                        isSelected ? 'bg-black/25 text-slate-950' : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {exprCount} expr
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Character Details & Expression Grid */}
          {activeChar ? (
            <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4">
              <div className="flex items-start justify-between border-b border-slate-800 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-semibold text-slate-100">{activeChar.name}</h4>
                    <code className="px-2 py-0.5 rounded bg-black/60 text-amber-300 font-mono text-xs border border-amber-500/20">
                      ID: {activeChar.id}
                    </code>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-emerald-300 border border-slate-700">
                      {activeChar.bookId && activeChar.isShared === false ? 'Book-Scoped' : 'Shared'}
                    </span>
                  </div>
                  {(activeChar.role || activeChar.age) && (
                    <p className="text-[11px] text-indigo-300 mt-1">
                      {[activeChar.role, activeChar.age ? `Age: ${activeChar.age}` : ''].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {activeChar.appearance && (
                    <p className="text-xs text-slate-300 mt-1">Appearance: {activeChar.appearance}</p>
                  )}
                  {activeChar.description && (
                    <p className="text-xs text-slate-400 mt-1">{activeChar.description}</p>
                  )}
                  {activeChar.aliases && activeChar.aliases.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {activeChar.aliases.map((alias) => (
                        <span
                          key={alias}
                          className="text-[10px] text-amber-300 bg-amber-950/50 border border-amber-800/40 px-1.5 py-0.5 rounded"
                        >
                          aka {alias}
                        </span>
                      ))}
                    </div>
                  )}
                  {activeChar.tags && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {activeChar.tags.map((t) => (
                        <span key={t} className="text-[10px] text-slate-400 bg-slate-800 px-1.5 py-0.5 rounded">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      setCharModalMode('edit');
                      setNewCharId(activeChar.id);
                      setNewCharName(activeChar.name);
                      setNewCharDescription(activeChar.description || '');
                      setNewCharAliases((activeChar.aliases || []).join(', '));
                      setNewCharRole(activeChar.role || '');
                      const initAge =
                        activeChar.currentAge !== undefined
                          ? String(activeChar.currentAge)
                          : activeChar.age || '';
                      setNewCharAge(initAge);
                      setNewCharBirthYear(
                        activeChar.birthYear !== undefined ? String(activeChar.birthYear) : ''
                      );
                      setNewCharBirthDate(activeChar.birthDate || '');
                      setNewCharAgePolicy(activeChar.ageProgressionPolicy || 'require_new');
                      setNewCharAppearance(activeChar.appearance || '');
                      setNewCharIsShared(activeChar.isShared !== false && !activeChar.bookId);
                      setNewCharTags((activeChar.tags || []).join(', '));
                      setNewCharDefaultPos(activeChar.defaultPosition || DEFAULT_CHARACTER_POSITION);
                      setNewCharScale(activeChar.defaultScale || DEFAULT_CHARACTER_SCALE);
                      setIsCharModalOpen(true);
                    }}
                    className="p-1.5 text-slate-400 hover:text-amber-400 rounded-lg hover:bg-slate-800 transition-colors"
                    title="Edit character profile and aliases"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDeleteCharacter(activeChar.id)}
                    className="p-1.5 text-slate-400 hover:text-red-400 rounded-lg hover:bg-red-950/30 transition-colors"
                    title="Delete character and all expressions"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Age-Based Appearance Settings & Progression Controls */}
              {(() => {
                const numericAge =
                  typeof activeChar.currentAge === 'number'
                    ? activeChar.currentAge
                    : parseNumericAge(activeChar.age);
                const sortedAges = getSortedAppearanceAges(activeChar);
                const ageEntries = getAgeAppearanceEntries(activeChar);
                const isPendingAge = hasPendingAgeAppearanceNotification(activeChar);
                const activeAgeEntry =
                  typeof selectedViewAge === 'number'
                    ? activeChar.ageAppearances?.[String(selectedViewAge)]
                    : undefined;
                const displayedExprs = activeAgeEntry
                  ? activeAgeEntry.expressions
                  : activeChar.expressions;
                const displayedDefaultExpr = activeAgeEntry
                  ? activeAgeEntry.defaultExpression
                  : activeChar.defaultExpression;

                return (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5">
                          <Calendar className="w-4 h-4 text-indigo-400" />
                          Age &amp; Appearance Progression
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAppearanceModalState({
                              char: activeChar,
                              targetAge:
                                activeChar.pendingAppearanceAge ??
                                numericAge ??
                                (sortedAges[sortedAges.length - 1] !== undefined
                                  ? sortedAges[sortedAges.length - 1] + 1
                                  : 12),
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/50 text-indigo-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          Add Age Appearance
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                        <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                          <span className="text-slate-400 block text-[10px]">Current Age</span>
                          <span className="text-sm font-bold text-slate-100 font-mono">
                            {numericAge !== undefined ? numericAge : 'Unspecified'}
                          </span>
                        </div>
                        <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
                          <span className="text-slate-400 block text-[10px]">Displayed Sprite Age</span>
                          <span
                            className={`text-sm font-bold font-mono ${
                              numericAge !== undefined &&
                              activeChar.currentAppearanceAge !== undefined &&
                              numericAge !== activeChar.currentAppearanceAge
                                ? 'text-amber-300'
                                : 'text-emerald-300'
                            }`}
                          >
                            {activeChar.currentAppearanceAge !== undefined
                              ? activeChar.currentAppearanceAge
                              : numericAge ?? 'Base'}
                          </span>
                        </div>
                        <div className="col-span-2 p-2 rounded-lg bg-slate-900 border border-slate-800">
                          <label className="text-slate-400 block text-[10px] mb-0.5">
                            When Aging Without New Sprite
                          </label>
                          <select
                            value={activeChar.ageProgressionPolicy || 'require_new'}
                            onChange={(e) =>
                              handleChangeAgePolicy(e.target.value as AgeProgressionPolicy)
                            }
                            className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-100"
                          >
                            <option value="require_new">Require new sprite (silhouette default)</option>
                            <option value="keep_previous">Keep previous age sprite</option>
                            <option value="ask">Ask user on age change</option>
                          </select>
                        </div>
                      </div>

                      {/* Quick Manual Age Controls */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="text-[11px] text-slate-400">Set / Advance Age:</span>
                        <input
                          type="number"
                          min={0}
                          max={999}
                          value={quickAgeInput}
                          onChange={(e) => setQuickAgeInput(e.target.value)}
                          placeholder="e.g. 12"
                          className="w-20 px-2 py-1 bg-slate-800 border border-slate-700 rounded text-xs text-slate-100 font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const parsed = parseInt(quickAgeInput, 10);
                            if (Number.isFinite(parsed)) handleApplyQuickAge(parsed);
                          }}
                          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 font-medium cursor-pointer"
                        >
                          Apply Age
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApplyQuickAge((numericAge ?? 11) + 1)}
                          className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs text-amber-300 font-semibold cursor-pointer"
                        >
                          +1 Year ({(numericAge ?? 11) + 1})
                        </button>
                        {(activeChar.birthYear !== undefined || activeChar.birthDate) && (
                          <span className="text-[10px] text-slate-400 ml-auto">
                            Born: {activeChar.birthDate || activeChar.birthYear}
                          </span>
                        )}
                      </div>

                      {/* Pending Age Appearance Notification */}
                      {isPendingAge && (
                        <div className="p-2.5 rounded-lg bg-indigo-950/70 border border-indigo-500/60 space-y-2">
                          <p className="text-xs font-semibold text-indigo-200 flex items-center gap-1.5">
                            <AlertCircle className="w-4 h-4 text-indigo-400 shrink-0" />
                            {formatAgeAppearanceNotification(activeChar)}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setAppearanceModalState({
                                  char: activeChar,
                                  targetAge:
                                    activeChar.pendingAppearanceAge ?? numericAge ?? 12,
                                })
                              }
                              className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] cursor-pointer"
                            >
                              Initialize New Appearance
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePendingAgeDecision('keep_previous')}
                              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] border border-slate-700 cursor-pointer"
                            >
                              Keep Previous Appearance
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePendingAgeDecision('decide_later')}
                              className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-slate-400 text-[11px] border border-slate-800 cursor-pointer"
                            >
                              Decide Later
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Age Tabs Selector */}
                      {sortedAges.length > 0 && (
                        <div className="pt-2 border-t border-slate-800/80 space-y-2">
                          <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                            Configured Age Appearances
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {ageEntries.map((entry) => {
                              const isTabSelected = selectedViewAge === entry.age;
                              const isActiveSprite = activeChar.currentAppearanceAge === entry.age;
                              return (
                                <button
                                  key={entry.age}
                                  type="button"
                                  onClick={() => setSelectedViewAge(entry.age)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border flex items-center gap-1.5 cursor-pointer transition-colors ${
                                    isTabSelected
                                      ? 'bg-indigo-500 text-white border-indigo-400 font-semibold'
                                      : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-600'
                                  }`}
                                >
                                  <span>Age {entry.age}</span>
                                  <span className="text-[9px] opacity-80">
                                    ({Object.keys(entry.expressions).length})
                                  </span>
                                  {isActiveSprite && (
                                    <span className="px-1 py-0.2 rounded bg-emerald-400/25 text-emerald-200 text-[9px] font-bold">
                                      ACTIVE
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                            {Object.keys(activeChar.expressions || {}).length > 0 && (
                              <button
                                type="button"
                                onClick={() => setSelectedViewAge('base')}
                                className={`px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer ${
                                  selectedViewAge === 'base'
                                    ? 'bg-slate-700 text-slate-100 border-slate-500 font-semibold'
                                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                                }`}
                              >
                                Base Active Map
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Expression Sprites List (Scoped to selectedViewAge when applicable) */}
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                          <Smile className="w-4 h-4 text-amber-400" />
                          {typeof selectedViewAge === 'number' && activeAgeEntry
                            ? `Age ${selectedViewAge} Expressions (${Object.keys(displayedExprs).length})`
                            : `Registered Expressions (${Object.keys(displayedExprs).length})`}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setAppearanceModalState({
                                char: activeChar,
                                targetAge:
                                  typeof selectedViewAge === 'number'
                                    ? selectedViewAge
                                    : numericAge ?? 12,
                              })
                            }
                            className="text-xs text-indigo-300 hover:text-indigo-200 flex items-center gap-1 cursor-pointer"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            Age / Outfit Wizard
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTargetCharIdForExpr(activeChar.id);
                              setTargetExprAge(
                                typeof selectedViewAge === 'number' ? selectedViewAge : null
                              );
                              setExprSlug('neutral');
                              setExprLabel('Neutral');
                              setPendingSpriteBlob(null);
                              setPendingSpritePreviewUrl(null);
                              setIsExprModalOpen(true);
                            }}
                            className="text-xs text-amber-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Expression
                          </button>
                        </div>
                      </div>

                      {activeAgeEntry?.appearanceDescription && (
                        <p className="text-[11px] text-slate-400 mb-2">
                          Age {activeAgeEntry.age} Notes: {activeAgeEntry.appearanceDescription}
                        </p>
                      )}

                      {Object.keys(displayedExprs).length === 0 ? (
                        <div className="p-8 border border-dashed border-slate-800 rounded-xl text-center">
                          <p className="text-xs text-slate-400">
                            No sprite expressions uploaded yet
                            {typeof selectedViewAge === 'number' ? ` for Age ${selectedViewAge}` : ` for ${activeChar.name}`}.
                          </p>
                          <button
                            onClick={() => {
                              setTargetCharIdForExpr(activeChar.id);
                              setTargetExprAge(
                                typeof selectedViewAge === 'number' ? selectedViewAge : null
                              );
                              setIsExprModalOpen(true);
                            }}
                            className="mt-3 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            Upload First Expression
                          </button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                          {Object.entries(displayedExprs).map(([slug, expr]) => {
                            const url =
                              typeof selectedViewAge === 'number' && activeAgeEntry
                                ? spriteUrls[`${activeChar.id}_age_${selectedViewAge}_${slug}`] ||
                                  spriteUrls[`${activeChar.id}_${slug}`]
                                : spriteUrls[`${activeChar.id}_${slug}`];
                            const isDefault = displayedDefaultExpr === slug;
                            const isCurrentlyPreviewed = previewExpression === slug;

                            return (
                              <div
                                key={slug}
                                onClick={() => setPreviewExpression(slug)}
                                className={`rounded-xl border p-2.5 transition-all cursor-pointer flex flex-col justify-between ${
                                  isCurrentlyPreviewed
                                    ? 'border-amber-400 bg-amber-500/10 shadow-lg ring-1 ring-amber-400/50'
                                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                                }`}
                              >
                                <div
                                  className="w-full aspect-[3/4] rounded-lg overflow-hidden flex items-end justify-center relative select-none"
                                  style={{
                                    backgroundImage:
                                      'linear-gradient(45deg, #181920 25%, transparent 25%), linear-gradient(-45deg, #181920 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #181920 75%), linear-gradient(-45deg, transparent 75%, #181920 75%)',
                                    backgroundSize: '16px 16px',
                                    backgroundColor: '#0d0e12',
                                  }}
                                >
                                  {url ? (
                                    <img
                                      src={url}
                                      alt={slug}
                                      className="max-h-full max-w-full object-contain pointer-events-none drop-shadow-md"
                                    />
                                  ) : (
                                    <div className="text-[10px] text-slate-500 p-2">Loading...</div>
                                  )}

                                  {isDefault && (
                                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-bold">
                                      DEFAULT
                                    </span>
                                  )}
                                </div>

                                <div className="mt-2 pt-2 border-t border-slate-800/80 flex items-center justify-between">
                                  <div>
                                    <p className="text-xs font-semibold text-slate-200 font-mono">{slug}</p>
                                    <p className="text-[10px] text-slate-400">{expr.label}</p>
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setReplacingExprKey(slug);
                                        replaceFileInputRef.current?.click();
                                      }}
                                      className="p-1 text-slate-400 hover:text-cyan-400 rounded"
                                      title="Replace image file"
                                    >
                                      <RefreshCw className="w-3 h-3" />
                                    </button>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteExpression(activeChar.id, slug);
                                      }}
                                      className="p-1 text-slate-400 hover:text-red-400 rounded"
                                      title="Delete expression"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Age-Specific Outfits (if configured) */}
                      {activeAgeEntry?.outfits && Object.keys(activeAgeEntry.outfits).length > 0 && (
                        <div className="mt-4 pt-3 border-t border-slate-800 space-y-2">
                          <span className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5">
                            <Shirt className="w-3.5 h-3.5" />
                            Age {activeAgeEntry.age} Outfits ({Object.keys(activeAgeEntry.outfits).length})
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {Object.values(activeAgeEntry.outfits).map((outfit) => (
                              <div
                                key={outfit.id}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                              >
                                <span className="font-semibold text-indigo-200">{outfit.name}</span>
                                <span className="text-slate-500 ml-1.5">
                                  ({Object.keys(outfit.expressions).length} expr)
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Archived Appearance History */}
                      {(activeChar.appearanceHistory?.length || 0) > 0 && (
                        <div className="mt-4 pt-3 border-t border-slate-800">
                          <button
                            type="button"
                            onClick={() => setShowAppearanceHistory(!showAppearanceHistory)}
                            className="text-xs font-medium text-slate-300 hover:text-amber-300 flex items-center gap-1.5 cursor-pointer"
                          >
                            <History className="w-3.5 h-3.5 text-amber-400" />
                            Archived Appearance History ({activeChar.appearanceHistory!.length})
                          </button>
                          {showAppearanceHistory && (
                            <div className="mt-2 space-y-2 max-h-48 overflow-y-auto">
                              {activeChar.appearanceHistory!.map((hist) => {
                                const firstSlug =
                                  hist.defaultExpression || Object.keys(hist.expressionsSnapshot)[0];
                                const thumbUrl =
                                  firstSlug &&
                                  spriteUrls[`${activeChar.id}_hist_${hist.id}_${firstSlug}`];
                                return (
                                  <div
                                    key={hist.id}
                                    className="p-2 rounded-lg bg-slate-950 border border-slate-800 flex items-center gap-3 text-[11px]"
                                  >
                                    {thumbUrl && (
                                      <img
                                        src={thumbUrl}
                                        alt={hist.label || 'Archived'}
                                        className="w-10 h-12 object-contain rounded bg-slate-900"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <p className="font-semibold text-slate-200">
                                        {hist.label || (hist.age !== null ? `Age ${hist.age}` : 'Base')}
                                        <span className="ml-2 text-[10px] text-slate-500 font-normal">
                                          ({hist.reason})
                                        </span>
                                      </p>
                                      <p className="text-[10px] text-slate-400">
                                        {Object.keys(hist.expressionsSnapshot).length} expression(s) preserved · Archived{' '}
                                        {new Date(hist.archivedAt).toLocaleDateString()}
                                      </p>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            <div className="p-8 text-center text-slate-500 bg-slate-900/40 rounded-xl border border-slate-800">
              No character registered yet. Click &quot;Register Character&quot; above to create one.
            </div>
          )}
        </div>

        {/* Right Column: Stage Alignment & Live Expression Preview (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4 sticky top-6">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-cyan-400" />
                Live Sprite Stage Preview
              </h4>
              <span className="text-[11px] text-slate-400">Story Play View</span>
            </div>

            {/* Background Sample Picker */}
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Preview Background</label>
              <select
                value={sampleBgId}
                onChange={(e) => setSampleBgId(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200"
              >
                {backgrounds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.id})
                  </option>
                ))}
              </select>
            </div>

            {/* Stage Viewport (uses exact Story Play age-resolution engine) */}
            {(() => {
              const resolvedPreview = resolveCharacterSpriteForStage(
                activeChar,
                previewExpression
              );
              const previewUrl =
                resolvedPreview.status === 'resolved' && resolvedPreview.expressionUsed
                  ? (resolvedPreview.displayAppearanceAge !== null &&
                      spriteUrls[
                        `${activeChar?.id}_age_${resolvedPreview.displayAppearanceAge}_${resolvedPreview.expressionUsed}`
                      ]) ||
                    spriteUrls[`${activeChar?.id}_${resolvedPreview.expressionUsed}`]
                  : null;

              const quickExprList =
                resolvedPreview.availableExpressionsForActiveAge.length > 0
                  ? resolvedPreview.availableExpressionsForActiveAge
                  : activeChar
                  ? Object.keys(activeChar.expressions)
                  : [];

              return (
                <>
                  <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 shadow-inner flex items-end justify-center">
                    {sampleBgUrl ? (
                      <div
                        className="absolute inset-0 bg-cover bg-center opacity-85"
                        style={{ backgroundImage: `url(${sampleBgUrl})` }}
                      />
                    ) : (
                      <div className="absolute inset-0 bg-gradient-to-b from-slate-900 to-indigo-950" />
                    )}

                    <div className="absolute inset-0 border-t border-cyan-500/10 flex">
                      <div className="w-1/3 border-r border-cyan-500/15" />
                      <div className="w-1/3 border-r border-cyan-500/15" />
                      <div className="w-1/3" />
                    </div>

                    {activeChar && resolvedPreview.status === 'resolved' && previewUrl ? (
                      <img
                        src={previewUrl}
                        alt={resolvedPreview.expressionUsed || previewExpression}
                        className="relative z-10 max-h-[85%] w-auto object-contain transition-all duration-200 drop-shadow-2xl"
                        style={{
                          transform: `scale(${activeChar.defaultScale || 1.0})`,
                        }}
                      />
                    ) : activeChar && resolvedPreview.status === 'silhouette' ? (
                      <div className="relative z-10 pb-2">
                        <FallbackSprite
                          characterId={activeChar.id}
                          characterName={activeChar.name}
                          expression={previewExpression}
                          currentAge={resolvedPreview.targetCurrentAge}
                          appearanceAge={resolvedPreview.displayAppearanceAge}
                          actionLabel={
                            resolvedPreview.targetCurrentAge !== null
                              ? 'Initialize New Appearance'
                              : 'Upload Sprite'
                          }
                          onInitializeClick={() =>
                            setAppearanceModalState({
                              char: activeChar,
                              targetAge: resolvedPreview.targetCurrentAge ?? 12,
                            })
                          }
                        />
                      </div>
                    ) : (
                      <div className="relative z-10 p-4 text-center text-xs text-slate-400">
                        Select or upload an expression to preview sprite over background
                      </div>
                    )}

                    <div className="absolute bottom-2 left-2 z-20 px-2 py-0.5 rounded bg-black/70 backdrop-blur-md text-[10px] text-amber-300 border border-amber-500/20 font-mono">
                      {activeChar?.name}
                      {resolvedPreview.displayAppearanceAge !== null
                        ? ` (Age ${resolvedPreview.displayAppearanceAge})`
                        : ''}
                      : {resolvedPreview.expressionUsed || previewExpression}
                    </div>
                  </div>

                  {activeChar && quickExprList.length > 0 && (
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1.5">
                        Test Expression Continuity (Active Age Only):
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {quickExprList.map((slug) => (
                          <button
                            key={slug}
                            onClick={() => setPreviewExpression(slug)}
                            className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                              previewExpression === slug
                                ? 'bg-amber-500 text-slate-950 font-semibold'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                            }`}
                          >
                            {slug}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Register / Edit Character Modal */}
      {isCharModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <User className="w-5 h-5 text-amber-400" />
                {charModalMode === 'create' ? 'Register New Character' : `Edit Profile: ${newCharName}`}
              </h3>
              <button
                onClick={() => setIsCharModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveCharacter} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Character ID (Slug)
                  </label>
                  <input
                    type="text"
                    required
                    disabled={charModalMode === 'edit'}
                    value={newCharId}
                    onChange={(e) => setNewCharId(e.target.value)}
                    placeholder="e.g. draco, luna_lovegood"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Full Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newCharName}
                    onChange={(e) => setNewCharName(e.target.value)}
                    placeholder="e.g. Draco Malfoy"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Name Aliases (Comma-separated)
                </label>
                <input
                  type="text"
                  value={newCharAliases}
                  onChange={(e) => setNewCharAliases(e.target.value)}
                  placeholder="e.g. Draco, Malfoy, Draco Malfoy"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Role (Optional)
                  </label>
                  <input
                    type="text"
                    value={newCharRole}
                    onChange={(e) => setNewCharRole(e.target.value)}
                    placeholder="e.g. Ravenclaw student"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Current Age (Optional Numeric)
                  </label>
                  <input
                    type="text"
                    value={newCharAge}
                    onChange={(e) => setNewCharAge(e.target.value)}
                    placeholder="Leave blank if unknown (e.g. 11)"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Birth Year (Optional)
                  </label>
                  <input
                    type="number"
                    value={newCharBirthYear}
                    onChange={(e) => setNewCharBirthYear(e.target.value)}
                    placeholder="e.g. 1980"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Birth Date (Optional)
                  </label>
                  <input
                    type="text"
                    value={newCharBirthDate}
                    onChange={(e) => setNewCharBirthDate(e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Aging Sprite Policy
                  </label>
                  <select
                    value={newCharAgePolicy}
                    onChange={(e) =>
                      setNewCharAgePolicy(e.target.value as AgeProgressionPolicy)
                    }
                    className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  >
                    <option value="require_new">Require New</option>
                    <option value="keep_previous">Keep Previous</option>
                    <option value="ask">Ask User</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Physical Appearance
                </label>
                <input
                  type="text"
                  value={newCharAppearance}
                  onChange={(e) => setNewCharAppearance(e.target.value)}
                  placeholder="e.g. Silver hair, pale features, dark robes"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Description &amp; Personality Cues
                </label>
                <input
                  type="text"
                  value={newCharDescription}
                  onChange={(e) => setNewCharDescription(e.target.value)}
                  placeholder="e.g. Sharp-tongued Slytherin heir with hidden doubts"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-xs text-slate-300 font-medium">Sharing Scope</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewCharIsShared(false)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border flex items-center gap-1 cursor-pointer ${
                      !newCharIsShared
                        ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <Lock className="w-3 h-3" />
                    Book-Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewCharIsShared(true)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border flex items-center gap-1 cursor-pointer ${
                      newCharIsShared
                        ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    Shared
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Default Stage Position
                  </label>
                  <select
                    value={newCharDefaultPos}
                    onChange={(e) => setNewCharDefaultPos(e.target.value as any)}
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200"
                  >
                    <option value="left">Left (22%)</option>
                    <option value="center">Center (50%)</option>
                    <option value="right">Right (78% - Default)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Default Scale ({newCharScale.toFixed(2)}x)
                  </label>
                  <input
                    type="range"
                    min="0.7"
                    max="1.3"
                    step="0.05"
                    value={newCharScale}
                    onChange={(e) => setNewCharScale(parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCharModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  {charModalMode === 'create' ? 'Save Character' : 'Save Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Upload Sprite Expression Modal */}
      {isExprModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <Upload className="w-5 h-5 text-amber-400" />
                Upload Sprite Expression
              </h3>
              <button
                onClick={() => setIsExprModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveExpression} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Target Character</label>
                <select
                  value={targetCharIdForExpr}
                  onChange={(e) => setTargetCharIdForExpr(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-200"
                >
                  {characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.id})
                    </option>
                  ))}
                </select>
              </div>

              {/* Quick Tag Selector Buttons */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Select Common Expression Tag or type custom:
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {COMMON_EXPRESSIONS.map((tag) => (
                    <button
                      type="button"
                      key={tag}
                      onClick={() => {
                        setExprSlug(tag);
                        setExprLabel(tag.charAt(0).toUpperCase() + tag.slice(1));
                      }}
                      className={`px-2.5 py-1 rounded text-xs cursor-pointer ${
                        exprSlug === tag
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Expression Slug
                  </label>
                  <input
                    type="text"
                    required
                    value={exprSlug}
                    onChange={(e) => setExprSlug(e.target.value)}
                    placeholder="e.g. neutral, uncertain"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Display Label
                  </label>
                  <input
                    type="text"
                    required
                    value={exprLabel}
                    onChange={(e) => setExprLabel(e.target.value)}
                    placeholder="e.g. Uncertain Smirk"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              {/* Drag & Drop Sprite Box */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Sprite File (Transparent PNG / WebP or Portrait JPG)
                </label>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    handleSpriteFile(e.dataTransfer.files);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${
                    dragActive
                      ? 'border-amber-400 bg-amber-500/10'
                      : 'border-slate-800 hover:border-slate-700 bg-slate-950/60'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/webp,image/jpeg,image/svg+xml"
                    onChange={(e) => handleSpriteFile(e.target.files)}
                    className="hidden"
                  />
                  {pendingSpritePreviewUrl ? (
                    <div className="flex flex-col items-center">
                      <div
                        className="w-28 h-36 rounded-lg overflow-hidden flex items-end justify-center mb-2"
                        style={{
                          backgroundImage:
                            'linear-gradient(45deg, #222 25%, transparent 25%), linear-gradient(-45deg, #222 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #222 75%), linear-gradient(-45deg, transparent 75%, #222 75%)',
                          backgroundSize: '12px 12px',
                          backgroundColor: '#111',
                        }}
                      >
                        <img
                          src={pendingSpritePreviewUrl}
                          alt="preview"
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <p className="text-xs text-emerald-400 font-medium">Ready to save</p>
                      <p className="text-[10px] text-slate-400">Click to choose another file</p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <Upload className="w-6 h-6 mx-auto text-slate-400 mb-2" />
                      <p className="text-xs font-medium text-slate-300">
                        Click or drag transparent sprite image here
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Supports PNG, WebP, JPG, or SVG
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsExprModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUploading || !pendingSpriteBlob}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
                >
                  {isUploading ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Save Expression
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Character Appearance Initialization / Update Modal */}
      {appearanceModalState && (
        <CharacterAppearanceModal
          character={appearanceModalState.char}
          initialTargetAge={appearanceModalState.targetAge}
          onSaved={async (updatedChar) => {
            await onRefresh();
            if (typeof updatedChar.currentAppearanceAge === 'number') {
              setSelectedViewAge(updatedChar.currentAppearanceAge);
            }
            setAppearanceModalState(null);
            setStatusMessage(
              `Saved Age ${updatedChar.currentAppearanceAge ?? ''} appearance for ${updatedChar.name}.`
            );
          }}
          onClose={() => setAppearanceModalState(null)}
        />
      )}
    </div>
  );
};
