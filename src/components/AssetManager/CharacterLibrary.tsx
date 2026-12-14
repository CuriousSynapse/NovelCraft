import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  CharacterAsset,
  CharacterExpression,
  AgeOutfitAsset,
  BackgroundAsset,
  BookRecord,
  SceneConfig,
  ImportedStoryRecord,
  AgeProgressionPolicy,
  OutfitCategory,
  StorySeason,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import { resolveCharacterAsset, normalizeAssetSlug } from '../../services/assetMatcher';
import {
  advanceCharacterAge,
  applyBookCharacterAgePolicyDecision,
  applyCharacterAgePolicyDecision,
  createAgeAppearanceVariant,
  DEFAULT_OUTFIT_SENTINEL,
  deleteCharacterAgeExpression,
  deleteCharacterOutfit,
  formatAgeAppearanceNotification,
  getAgeAppearanceEntries,
  getAppearanceVariantsForAge,
  getBookCharacterAgeState,
  getSortedAppearanceAges,
  hasPendingAgeAppearanceNotification,
  parseNumericAge,
  renameCharacterExpressionLabel,
  resolveActiveVariantForAgeEntry,
  resolveCharacterSpriteForStage,
  saveCharacterAgeAppearance,
  selectBookCharacterAppearance,
  setBookCharacterAge,
  setCharacterDefaultExpression,
  setDefaultAppearanceForAge,
  setDefaultOutfitForCharacterAppearance,
  updateBookCharacterAgePolicy,
  updateCharacterOutfitMetadata,
  updateCharacterSeasonalOutfitConfig,
} from '../../services/characterAgeService';
import {
  getCharacterOutfitCatalog,
  inferOutfitCategoryAndTags,
  OUTFIT_CATEGORIES,
  OUTFIT_CATEGORY_LABELS,
  shouldIgnoreLegacyStaleOutfit,
} from '../../services/characterOutfitService';
import {
  getEffectiveSeasonalOutfitConfig,
  SEASON_LABELS,
  STORY_SEASONS,
} from '../../services/seasonalOutfitService';
import {
  auditCharacterAssetReferences,
  CHARACTER_CATEGORY_OPTIONS,
  CharacterAssetReferenceAudit,
  CharacterCategoryFilter,
  CharacterRosterSummary,
  CharacterSortMode,
  getCharacterRosterSummary,
  getScopedExpressionsForSelection,
  matchesCharacterSearch,
  sortCharacters,
} from '../../services/characterLibraryUtils';
import { CharacterAppearanceModal } from './CharacterAppearanceModal';
import { FallbackSprite } from '../common/FallbackSprite';
import {
  DEFAULT_CHARACTER_POSITION,
  DEFAULT_CHARACTER_SCALE,
  DEFAULT_CHARACTER_Y,
  getPositionPresetX,
} from '../../services/stagePositioning';
import {
  isCharacterAssetPlayer,
  isPlayerSpriteVisibleForBook,
  setPlayerSpriteVisibilityForBook,
} from '../../services/playerCharacterProfileService';
import {
  User,
  Plus,
  Upload,
  Trash2,
  RefreshCw,
  Check,
  Smile,
  Layers,
  Sparkles,
  Eye,
  EyeOff,
  AlertCircle,
  AlertTriangle,
  Edit3,
  Globe,
  Lock,
  Calendar,
  History,
  Shirt,
  Search,
  X,
  ArrowLeft,
  Star,
  ArrowUpDown,
  ChevronRight,
  Image as ImageIcon,
} from 'lucide-react';

interface CharacterLibraryProps {
  characters: CharacterAsset[];
  backgrounds: BackgroundAsset[];
  books?: BookRecord[];
  activeBook?: BookRecord | null;
  scenes?: SceneConfig[];
  stories?: ImportedStoryRecord[];
  onRefresh: () => Promise<void>;
  onBookUpdated?: (updatedBook: BookRecord) => Promise<void> | void;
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

type PendingConfirmAction =
  | {
      type: 'delete_character';
      char: CharacterAsset;
      audit: CharacterAssetReferenceAudit;
    }
  | {
      type: 'delete_expression';
      char: CharacterAsset;
      slug: string;
      scopeLabel: string;
      age?: number;
      variantId?: string;
      audit: CharacterAssetReferenceAudit;
    }
  | {
      type: 'replace_expression';
      char: CharacterAsset;
      slug: string;
      scopeLabel: string;
      audit: CharacterAssetReferenceAudit;
    };

const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, #161b26 25%, transparent 25%), linear-gradient(-45deg, #161b26 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #161b26 75%), linear-gradient(-45deg, transparent 75%, #161b26 75%)',
  backgroundSize: '16px 16px',
  backgroundColor: '#0b0f17',
};

export const CharacterLibrary: React.FC<CharacterLibraryProps> = ({
  characters,
  backgrounds,
  books = [],
  activeBook,
  scenes = [],
  stories = [],
  onRefresh,
  onBookUpdated,
}) => {
  const [selectedCharId, setSelectedCharId] = useState<string>(
    characters[0]?.id || ''
  );
  const [mobilePanelView, setMobilePanelView] = useState<'roster' | 'details'>('roster');

  // Roster Search, Category Filter & Sort State (strictly client-side & non-mutating)
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CharacterCategoryFilter>('all');
  const [sortMode, setSortMode] = useState<CharacterSortMode>('alphabetical');

  const [previewExpression, setPreviewExpression] = useState<string>('neutral');
  const [sampleBgId, setSampleBgId] = useState<string>(
    backgrounds[0]?.id || ''
  );
  const [spriteUrls, setSpriteUrls] = useState<Record<string, string>>({});
  const [blobUrlsById, setBlobUrlsById] = useState<Record<string, string>>({});
  const [bgUrls, setBgUrls] = useState<Record<string, string>>({});

  // Modals & feedback state
  const [isCharModalOpen, setIsCharModalOpen] = useState(false);
  const [charModalMode, setCharModalMode] = useState<'create' | 'edit'>('create');
  const [isExprModalOpen, setIsExprModalOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Lightbox / Rename / Reference Confirmation Modals
  const [lightboxPreview, setLightboxPreview] = useState<{
    title: string;
    subtitle?: string;
    url: string;
  } | null>(null);
  const [renameExprState, setRenameExprState] = useState<{
    charId: string;
    slug: string;
    currentLabel: string;
    age?: number;
    variantId?: string;
  } | null>(null);
  const [renameLabelInput, setRenameLabelInput] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);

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
  const [editDisplayPlayerSprite, setEditDisplayPlayerSprite] = useState<boolean>(true);

  // Age-based appearance tabs, multiple variants per age, & modal state
  const [selectedViewAge, setSelectedViewAge] = useState<number | 'base'>('base');
  const [selectedVariantId, setSelectedVariantId] = useState<string | undefined>(undefined);
  const [newVariantNameInput, setNewVariantNameInput] = useState<string>('');
  const [appearanceModalState, setAppearanceModalState] = useState<{
    char: CharacterAsset;
    targetAge?: number;
    variantId?: string;
    outfitMode?: boolean;
    outfitId?: string;
    outfitName?: string;
    outfitCategory?: OutfitCategory;
    outfitContextTags?: string[];
    outfitSeasons?: StorySeason[];
  } | null>(null);
  const [previewOutfitId, setPreviewOutfitId] = useState<string>('');
  const [editingOutfit, setEditingOutfit] = useState<{
    age: number;
    variantId?: string;
    outfitId: string;
    name: string;
    category: OutfitCategory;
    contextTagsText: string;
    seasons: StorySeason[];
    description: string;
  } | null>(null);
  const [quickAgeInput, setQuickAgeInput] = useState<string>('');
  const [showAppearanceHistory, setShowAppearanceHistory] = useState(false);

  // New Expression Form
  const [targetCharIdForExpr, setTargetCharIdForExpr] = useState('');
  const [targetExprAge, setTargetExprAge] = useState<number | null>(null);
  const [targetExprVariantId, setTargetExprVariantId] = useState<string | undefined>(undefined);
  const [exprSlug, setExprSlug] = useState('neutral');
  const [exprLabel, setExprLabel] = useState('Neutral');
  const [pendingSpriteBlob, setPendingSpriteBlob] = useState<Blob | null>(null);
  const [pendingSpritePreviewUrl, setPendingSpritePreviewUrl] = useState<string | null>(null);

  // Replace sprite state
  const [replacingExprKey, setReplacingExprKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);
  const stagePreviewSectionRef = useRef<HTMLDivElement>(null);

  const libraryContext = useMemo(
    () => ({
      activeBook,
      books,
      scenes,
      stories,
    }),
    [activeBook, books, scenes, stories]
  );

  // Keep selectedCharId valid when characters list loads or changes
  useEffect(() => {
    if (characters.length === 0) {
      if (selectedCharId !== '') setSelectedCharId('');
      return;
    }
    if (!selectedCharId || !characters.some((c) => c.id === selectedCharId)) {
      setSelectedCharId(characters[0].id);
    }
  }, [characters, selectedCharId]);

  const activeChar = characters.find((c) => c.id === selectedCharId) || characters[0];
  const activeCharBookState = activeChar
    ? getBookCharacterAgeState(activeBook, activeChar, books)
    : null;

  const activeStoryForBook = useMemo(
    () =>
      activeBook
        ? stories.find(
            (s) =>
              s.id === activeBook.activeStoryId ||
              (activeBook.storyId && s.id === activeBook.storyId)
          ) || null
        : null,
    [activeBook, stories]
  );

  const isSelectedCharPlayer = useMemo(
    () =>
      isCharacterAssetPlayer({
        character: activeChar,
        characters,
        activeBook,
        activeStory: activeStoryForBook,
      }),
    [activeChar, characters, activeBook, activeStoryForBook]
  );

  const displayPlayerSprite = isPlayerSpriteVisibleForBook(activeBook);

  const isModalCharPlayer = useMemo(() => {
    if (charModalMode !== 'edit' || !newCharId) return false;
    const modalChar = characters.find((c) => c.id === newCharId);
    return isCharacterAssetPlayer({
      character: modalChar,
      characters,
      activeBook,
      activeStory: activeStoryForBook,
    });
  }, [charModalMode, newCharId, characters, activeBook, activeStoryForBook]);

  const handleToggleDisplayPlayerSprite = async (nextVisible: boolean) => {
    if (!activeBook) return;
    try {
      const updatedBook = setPlayerSpriteVisibilityForBook(activeBook, nextVisible);
      if (onBookUpdated) {
        await onBookUpdated(updatedBook);
      } else {
        await assetRepository.saveBook(updatedBook);
      }
      setEditDisplayPlayerSprite(nextVisible);
      setStatusMessage(
        nextVisible
          ? `Player sprite visibility enabled for "${activeBook.title}".`
          : `Player sprite hidden on stage for "${activeBook.title}". Identity, dialogue, voice, Story Memory, and interactions remain active.`
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to update player sprite visibility setting.');
    }
  };

  // Build roster summaries and category counts without mutating stored data
  const rosterSummaries = useMemo(() => {
    const map = new Map<string, CharacterRosterSummary>();
    for (const char of characters) {
      map.set(char.id, getCharacterRosterSummary(char, characters, libraryContext));
    }
    return map;
  }, [characters, libraryContext]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CharacterCategoryFilter, number> = {
      all: characters.length,
      player: 0,
      student: 0,
      teacher_staff: 0,
      family: 0,
      other: 0,
    };
    for (const char of characters) {
      if (searchQuery.trim() && !matchesCharacterSearch(char, searchQuery)) continue;
      const summary = rosterSummaries.get(char.id);
      if (summary) {
        counts[summary.category] += 1;
      }
    }
    if (searchQuery.trim()) {
      counts.all =
        counts.player +
        counts.student +
        counts.teacher_staff +
        counts.family +
        counts.other;
    }
    return counts;
  }, [characters, rosterSummaries, searchQuery]);

  const filteredAndSortedCharacters = useMemo(() => {
    const matching = characters.filter((char) => {
      if (!matchesCharacterSearch(char, searchQuery)) return false;
      if (categoryFilter === 'all') return true;
      return rosterSummaries.get(char.id)?.category === categoryFilter;
    });
    return sortCharacters(matching, sortMode, libraryContext);
  }, [characters, searchQuery, categoryFilter, sortMode, rosterSummaries, libraryContext]);

  // Auto-sync preview expression, active age tab, and variant when character or active book changes
  useEffect(() => {
    if (!activeChar) return;
    const bookState = getBookCharacterAgeState(activeBook, activeChar, books);
    const sortedAges = getSortedAppearanceAges(activeChar);
    const activeNumAge =
      bookState.currentAge !== undefined
        ? bookState.currentAge
        : parseNumericAge(activeChar.age);

    let nextViewAge: number | 'base' = 'base';
    if (sortedAges.length > 0) {
      if (
        bookState.currentAppearanceAge !== undefined &&
        activeChar.ageAppearances?.[String(bookState.currentAppearanceAge)]
      ) {
        nextViewAge = bookState.currentAppearanceAge;
      } else if (
        activeNumAge !== undefined &&
        activeChar.ageAppearances?.[String(activeNumAge)]
      ) {
        nextViewAge = activeNumAge;
      } else {
        nextViewAge = sortedAges[sortedAges.length - 1];
      }
    }
    setSelectedViewAge(nextViewAge);

    if (typeof nextViewAge === 'number' && activeChar.ageAppearances?.[String(nextViewAge)]) {
      const entry = activeChar.ageAppearances[String(nextViewAge)];
      const resolvedVar = resolveActiveVariantForAgeEntry(
        entry,
        nextViewAge === bookState.currentAge ? bookState.activeAppearanceId : undefined
      );
      setSelectedVariantId(resolvedVar?.id || entry.defaultVariantId || 'default');
    } else {
      setSelectedVariantId(undefined);
    }

    setQuickAgeInput(activeNumAge !== undefined ? String(activeNumAge) : '');
    setPreviewOutfitId('');
    setEditingOutfit(null);

    const spriteInfo = resolveCharacterSpriteForStage(activeChar, previewExpression, undefined, {
      book: activeBook,
      allBooks: books,
    });
    const availForActive = spriteInfo.availableExpressionsForActiveAge || [];
    if (availForActive.length > 0 && !availForActive.includes(previewExpression)) {
      setPreviewExpression(availForActive[0]);
    } else if (availForActive.length === 0 && !activeChar.expressions[previewExpression]) {
      setPreviewExpression(
        activeChar.defaultExpression || Object.keys(activeChar.expressions)[0] || 'neutral'
      );
    }
  }, [
    activeChar?.id,
    activeBook?.id,
    activeCharBookState?.currentAge,
    activeCharBookState?.activeAppearanceId,
  ]);

  // Load all sprite URLs for all characters (base, ageAppearances, variants, outfits, and history)
  useEffect(() => {
    let isMounted = true;
    const loadUrls = async () => {
      const urls: Record<string, string> = {};
      const byBlobId: Record<string, string> = {};
      const blobUrlMemo = new Map<string, string>();
      const resolveBlob = async (blobId: string): Promise<string | null> => {
        if (!blobId) return null;
        if (blobUrlMemo.has(blobId)) return blobUrlMemo.get(blobId)!;
        const url = await assetRepository.getBlobUrl(blobId);
        if (url) {
          blobUrlMemo.set(blobId, url);
          byBlobId[blobId] = url;
        }
        return url;
      };

      for (const char of characters) {
        if (char.seasonalOutfitConfig?.winterOuterwear?.jacket?.blobId) {
          await resolveBlob(char.seasonalOutfitConfig.winterOuterwear.jacket.blobId);
        }
        if (char.seasonalOutfitConfig?.winterOuterwear?.scarf?.blobId) {
          await resolveBlob(char.seasonalOutfitConfig.winterOuterwear.scarf.blobId);
        }
        for (const [exprKey, expr] of Object.entries(char.expressions || {})) {
          const url = await resolveBlob(expr.blobId);
          if (url) urls[`${char.id}_${exprKey}`] = url;
        }
        for (const [ageKey, entry] of Object.entries(char.ageAppearances || {})) {
          if (entry.seasonalOutfitConfig?.winterOuterwear?.jacket?.blobId) {
            await resolveBlob(entry.seasonalOutfitConfig.winterOuterwear.jacket.blobId);
          }
          if (entry.seasonalOutfitConfig?.winterOuterwear?.scarf?.blobId) {
            await resolveBlob(entry.seasonalOutfitConfig.winterOuterwear.scarf.blobId);
          }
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
          for (const variant of getAppearanceVariantsForAge(entry)) {
            if (variant.seasonalOutfitConfig?.winterOuterwear?.jacket?.blobId) {
              await resolveBlob(variant.seasonalOutfitConfig.winterOuterwear.jacket.blobId);
            }
            if (variant.seasonalOutfitConfig?.winterOuterwear?.scarf?.blobId) {
              await resolveBlob(variant.seasonalOutfitConfig.winterOuterwear.scarf.blobId);
            }
            for (const [exprKey, expr] of Object.entries(variant.expressions || {})) {
              const url = await resolveBlob(expr.blobId);
              if (url) urls[`${char.id}_age_${ageKey}_var_${variant.id}_${exprKey}`] = url;
            }
            for (const [outfitId, outfit] of Object.entries(variant.outfits || {})) {
              for (const [exprKey, expr] of Object.entries(outfit.expressions || {})) {
                const url = await resolveBlob(expr.blobId);
                if (url) {
                  urls[`${char.id}_age_${ageKey}_var_${variant.id}_outfit_${outfitId}_${exprKey}`] =
                    url;
                }
              }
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
      if (isMounted) {
        setSpriteUrls(urls);
        setBlobUrlsById(byBlobId);
      }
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

  const openCreateCharacterModal = () => {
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
  };

  const openEditCharacterModal = (char: CharacterAsset) => {
    setCharModalMode('edit');
    setNewCharId(char.id);
    setNewCharName(char.name);
    setNewCharDescription(char.description || '');
    setNewCharAliases((char.aliases || []).join(', '));
    setNewCharRole(char.role || '');
    const initAge = char.currentAge !== undefined ? String(char.currentAge) : char.age || '';
    setNewCharAge(initAge);
    setNewCharBirthYear(char.birthYear !== undefined ? String(char.birthYear) : '');
    setNewCharBirthDate(char.birthDate || '');
    setNewCharAgePolicy(char.ageProgressionPolicy || 'require_new');
    setNewCharAppearance(char.appearance || '');
    setNewCharIsShared(char.isShared !== false && !char.bookId);
    setNewCharTags((char.tags || []).join(', '));
    setNewCharDefaultPos(char.defaultPosition || DEFAULT_CHARACTER_POSITION);
    setNewCharScale(char.defaultScale || DEFAULT_CHARACTER_SCALE);
    setEditDisplayPlayerSprite(isPlayerSpriteVisibleForBook(activeBook));
    setIsCharModalOpen(true);
  };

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
      const existingById = characters.find((c) => c.id === cleanId);
      if (existingById) {
        setErrorMessage(`Character ID "${cleanId}" is already registered (${existingById.name}). Choose a distinct slug ID.`);
        return;
      }
      const existingMatch = resolveCharacterAsset(cleanId, newCharName.trim(), characters);
      if (existingMatch && (existingMatch.isShared !== false || existingMatch.bookId === activeBook?.id)) {
        setErrorMessage(
          `Character "${existingMatch.name}" (${existingMatch.id}) matches an existing alias. Use a unique ID if registering an intentionally separate character.`
        );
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
        bookId: newCharIsShared ? undefined : existing?.bookId || activeBook?.id,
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

      if (
        charModalMode === 'edit' &&
        activeBook &&
        isModalCharPlayer &&
        editDisplayPlayerSprite !== isPlayerSpriteVisibleForBook(activeBook)
      ) {
        const updatedBook = setPlayerSpriteVisibilityForBook(activeBook, editDisplayPlayerSprite);
        if (onBookUpdated) {
          await onBookUpdated(updatedBook);
        } else {
          await assetRepository.saveBook(updatedBook);
        }
      }

      await onRefresh();
      setSelectedCharId(cleanId);
      setIsCharModalOpen(false);
      setStatusMessage(
        charModalMode === 'create'
          ? `Character "${baseChar.name}" (${cleanId}) created.`
          : `Character "${baseChar.name}" (${cleanId}) profile updated.`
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
        const activeBookAge = activeCharBookState?.currentAge ?? activeChar?.currentAge;
        await saveCharacterAgeAppearance(targetCharIdForExpr, {
          age: targetExprAge,
          variantId: targetExprVariantId,
          bookId: activeBook?.id,
          newSpriteUploads: [
            {
              slug: cleanSlug,
              label: exprLabel.trim() || cleanSlug,
              blob: pendingSpriteBlob,
            },
          ],
          makeActive: activeBookAge === targetExprAge,
        });
        if (activeBook) {
          const refreshedBook = await assetRepository.getBook(activeBook.id);
          if (refreshedBook && onBookUpdated) await onBookUpdated(refreshedBook);
        }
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
          ? `Expression "${cleanSlug}" uploaded for ${targetCharIdForExpr} (Age ${targetExprAge}).`
          : `Expression "${cleanSlug}" uploaded for ${targetCharIdForExpr}.`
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
        const ageEntry = activeChar.ageAppearances[String(selectedViewAge)];
        const activeVar = selectedVariantId
          ? ageEntry.variants?.[selectedVariantId]
          : undefined;
        const existingExpr =
          activeVar?.expressions[replacingExprKey] || ageEntry.expressions[replacingExprKey];
        await saveCharacterAgeAppearance(activeChar.id, {
          age: selectedViewAge,
          variantId: activeVar?.id || selectedVariantId,
          bookId: activeBook?.id,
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
      setStatusMessage(`Replaced image for expression "${replacingExprKey}".`);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to replace expression image');
    } finally {
      setIsUploading(false);
      setReplacingExprKey(null);
      if (replaceFileInputRef.current) {
        replaceFileInputRef.current.value = '';
      }
    }
  };

  const requestReplaceExpression = (
    char: CharacterAsset,
    slug: string,
    expr: CharacterExpression,
    scopeLabel: string
  ) => {
    const audit = auditCharacterAssetReferences(
      char,
      typeof selectedViewAge === 'number'
        ? {
            scope: 'age_expression',
            slug,
            blobId: expr.blobId,
            age: selectedViewAge,
            variantId: selectedVariantId,
          }
        : {
            scope: 'base_expression',
            slug,
            blobId: expr.blobId,
          },
      libraryContext
    );

    if (audit.hasReferences) {
      setPendingConfirm({
        type: 'replace_expression',
        char,
        slug,
        scopeLabel,
        audit,
      });
      return;
    }

    setReplacingExprKey(slug);
    replaceFileInputRef.current?.click();
  };

  const requestDeleteExpression = (
    char: CharacterAsset,
    slug: string,
    expr: CharacterExpression,
    scopeLabel: string
  ) => {
    const audit = auditCharacterAssetReferences(
      char,
      typeof selectedViewAge === 'number'
        ? {
            scope: 'age_expression',
            slug,
            blobId: expr.blobId,
            age: selectedViewAge,
            variantId: selectedVariantId,
          }
        : {
            scope: 'base_expression',
            slug,
            blobId: expr.blobId,
          },
      libraryContext
    );

    setPendingConfirm({
      type: 'delete_expression',
      char,
      slug,
      scopeLabel,
      age: typeof selectedViewAge === 'number' ? selectedViewAge : undefined,
      variantId: typeof selectedViewAge === 'number' ? selectedVariantId : undefined,
      audit,
    });
  };

  const requestDeleteCharacter = (char: CharacterAsset) => {
    const audit = auditCharacterAssetReferences(
      char,
      { scope: 'character' },
      libraryContext
    );
    setPendingConfirm({
      type: 'delete_character',
      char,
      audit,
    });
  };

  const handleConfirmPendingAction = async () => {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setPendingConfirm(null);

    if (action.type === 'replace_expression') {
      setReplacingExprKey(action.slug);
      replaceFileInputRef.current?.click();
      return;
    }

    if (action.type === 'delete_expression') {
      try {
        if (
          action.age !== undefined &&
          action.char.ageAppearances?.[String(action.age)]
        ) {
          await deleteCharacterAgeExpression(
            action.char.id,
            action.age,
            action.slug,
            assetRepository,
            action.variantId
          );
        } else {
          await assetRepository.deleteCharacterExpression(action.char.id, action.slug);
        }
        await onRefresh();
        setStatusMessage(`Deleted expression "${action.slug}" from ${action.scopeLabel}.`);
      } catch (err: any) {
        setErrorMessage(err?.message || 'Failed to delete expression.');
      }
      return;
    }

    if (action.type === 'delete_character') {
      try {
        await assetRepository.deleteCharacter(action.char.id);
        await onRefresh();
        const remaining = characters.filter((c) => c.id !== action.char.id);
        setSelectedCharId(remaining[0]?.id || '');
        setMobilePanelView('roster');
        setStatusMessage(`Deleted character "${action.char.name}" (${action.char.id}).`);
      } catch (err: any) {
        setErrorMessage(err?.message || 'Failed to delete character.');
      }
    }
  };

  const handleSetDefaultExpression = async (slug: string) => {
    if (!activeChar) return;
    try {
      await setCharacterDefaultExpression(
        activeChar.id,
        slug,
        typeof selectedViewAge === 'number'
          ? { age: selectedViewAge, variantId: selectedVariantId }
          : undefined
      );
      await onRefresh();
      setPreviewExpression(slug);
      setStatusMessage(`Set "${slug}" as default expression.`);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to set default expression.');
    }
  };

  const handleSaveRenameLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameExprState || !renameLabelInput.trim()) return;
    try {
      await renameCharacterExpressionLabel(
        renameExprState.charId,
        renameExprState.slug,
        renameLabelInput.trim(),
        renameExprState.age !== undefined
          ? { age: renameExprState.age, variantId: renameExprState.variantId }
          : undefined
      );
      await onRefresh();
      setRenameExprState(null);
      setStatusMessage(`Updated expression label for "${renameExprState.slug}".`);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to update expression label.');
    }
  };

  // Handle quick age advance or set age strictly on the active book (when activeBook exists)
  const handleApplyQuickAge = async (newAge: number) => {
    if (!activeChar || !Number.isFinite(newAge) || newAge < 0) return;

    if (activeBook) {
      const res = await setBookCharacterAge(activeBook, activeChar, newAge);
      await onBookUpdated?.(res.book);
      await onRefresh();
      setQuickAgeInput(String(newAge));
      if (res.character.ageAppearances?.[String(newAge)]) {
        setSelectedViewAge(newAge);
      }
      setStatusMessage(
        `${activeChar.name} updated to Age ${newAge} in "${activeBook.title}".` +
          (res.character.ageAppearances?.[String(newAge)]
            ? ` Active sprite: Age ${newAge}.`
            : ` No Age ${newAge} sprite uploaded yet (showing silhouette).`)
      );
      return;
    }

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

  const handleChangeAgePolicy = async (policy: AgeProgressionPolicy) => {
    if (!activeChar) return;
    if (activeBook) {
      const res = await updateBookCharacterAgePolicy(activeBook, activeChar, policy);
      await onBookUpdated?.(res.book);
      await onRefresh();
      setStatusMessage(`Age progression policy in "${activeBook.title}" set to "${policy}".`);
      return;
    }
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

  const handlePendingAgeDecision = async (decision: 'keep_previous' | 'decide_later') => {
    if (!activeChar) return;
    if (activeBook) {
      const res = await applyBookCharacterAgePolicyDecision(activeBook, activeChar, decision);
      await onBookUpdated?.(res.book);
      await onRefresh();
      setStatusMessage(
        decision === 'keep_previous'
          ? `${activeChar.name} will continue displaying their Age ${res.state.currentAppearanceAge ?? 'previous'} sprite in "${activeBook.title}".`
          : `Deferred appearance update for ${activeChar.name} in "${activeBook.title}".`
      );
      return;
    }
    const updated = applyCharacterAgePolicyDecision(activeChar, decision);
    await assetRepository.saveCharacter(updated);
    await onRefresh();
    setStatusMessage(
      decision === 'keep_previous'
        ? `${activeChar.name} will continue displaying their Age ${updated.currentAppearanceAge ?? 'previous'} sprite.`
        : `Deferred appearance update for ${activeChar.name}. Neutral silhouette will display until updated.`
    );
  };

  const handleSelectAppearanceForActiveBook = async (
    age: number,
    variantId: string,
    outfitId?: string
  ) => {
    if (!activeChar || !activeBook) return;
    let workingBook = activeBook;
    const curState = getBookCharacterAgeState(workingBook, activeChar, books);
    if (curState.currentAge !== age) {
      const ageRes = await setBookCharacterAge(workingBook, activeChar, age);
      workingBook = ageRes.book;
    }
    const varRes = await selectBookCharacterAppearance(workingBook, activeChar, {
      appearanceId: variantId,
      outfitId,
    });
    setSelectedViewAge(age);
    setSelectedVariantId(variantId);
    await onBookUpdated?.(varRes.book);
    await onRefresh();
    setStatusMessage(
      outfitId === ''
        ? `Returned ${activeChar.name} to their default outfit in "${activeBook.title}".`
        : outfitId
        ? `Temporarily equipped outfit "${outfitId}" for ${activeChar.name} in "${activeBook.title}".`
        : `Activated Age ${age} appearance "${variantId}" for ${activeChar.name} in "${activeBook.title}".`
    );
  };

  const handleSetDefaultOutfit = async (
    age: number,
    variantId: string | undefined,
    outfitId: string | null
  ) => {
    if (!activeChar) return;
    await setDefaultOutfitForCharacterAppearance(activeChar.id, {
      age,
      variantId,
      outfitId,
    });
    await onRefresh();
    setStatusMessage(
      outfitId
        ? `Set "${outfitId}" as the default outfit for ${activeChar.name} (Age ${age}).`
        : `Restored base appearance as the default outfit for ${activeChar.name} (Age ${age}).`
    );
  };

  const handleSaveOutfitMetadata = async () => {
    if (!activeChar || !editingOutfit) return;
    const parsedTags = editingOutfit.contextTagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await updateCharacterOutfitMetadata(activeChar.id, {
      age: editingOutfit.age,
      variantId: editingOutfit.variantId,
      outfitId: editingOutfit.outfitId,
      name: editingOutfit.name,
      description: editingOutfit.description,
      category: editingOutfit.category,
      contextTags: parsedTags,
      seasons: editingOutfit.seasons,
    });
    setEditingOutfit(null);
    await onRefresh();
    setStatusMessage(`Updated outfit "${editingOutfit.name}".`);
  };

  const handleAssignSeasonOutfit = async (
    season: StorySeason,
    outfitId: string,
    age?: number,
    variantId?: string
  ) => {
    if (!activeChar) return;
    await updateCharacterSeasonalOutfitConfig(activeChar.id, {
      age,
      variantId,
      seasonOutfitUpdates: {
        [season]: outfitId || null,
      },
    });
    await onRefresh();
    setStatusMessage(
      outfitId
        ? `Assigned ${SEASON_LABELS[season]} outfit for ${activeChar.name}.`
        : `Cleared ${SEASON_LABELS[season]} outfit for ${activeChar.name} (falls back to Default Outfit).`
    );
  };

  const handleUploadWinterOuterwear = async (
    slot: 'jacket' | 'scarf',
    files: FileList | null,
    age?: number,
    variantId?: string
  ) => {
    if (!activeChar || !files || files.length === 0) return;
    const file = files[0];
    await updateCharacterSeasonalOutfitConfig(activeChar.id, {
      age,
      variantId,
      ...(slot === 'jacket'
        ? { winterJacketBlob: file, winterJacketLabel: 'Winter Jacket' }
        : { winterScarfBlob: file, winterScarfLabel: 'Winter Scarf' }),
    });
    await onRefresh();
    setStatusMessage(
      `Uploaded Winter ${slot === 'jacket' ? 'Jacket / Coat' : 'Scarf'} overlay for ${activeChar.name}.`
    );
  };

  const handleRemoveWinterOuterwear = async (
    slot: 'jacket' | 'scarf',
    age?: number,
    variantId?: string
  ) => {
    if (!activeChar) return;
    await updateCharacterSeasonalOutfitConfig(activeChar.id, {
      age,
      variantId,
      ...(slot === 'jacket' ? { winterJacketBlob: null } : { winterScarfBlob: null }),
    });
    await onRefresh();
    setStatusMessage(
      `Removed Winter ${slot === 'jacket' ? 'Jacket / Coat' : 'Scarf'} overlay for ${activeChar.name}.`
    );
  };

  const handleDeleteOutfit = async (
    age: number,
    variantId: string | undefined,
    outfitId: string,
    outfitName: string
  ) => {
    if (!activeChar) return;
    await deleteCharacterOutfit(activeChar.id, { age, variantId, outfitId });
    if (activeBook) {
      const state = getBookCharacterAgeState(activeBook, activeChar, books);
      if (state.activeOutfitId === outfitId) {
        const res = await selectBookCharacterAppearance(activeBook, activeChar, { outfitId: '' });
        await onBookUpdated?.(res.book);
      }
    }
    await onRefresh();
    setStatusMessage(`Removed outfit "${outfitName}" from Age ${age}.`);
  };

  const handleSetDefaultVariant = async (age: number, variantId: string) => {
    if (!activeChar) return;
    await setDefaultAppearanceForAge(activeChar.id, age, variantId);
    await onRefresh();
    setStatusMessage(`Marked "${variantId}" as default appearance for Age ${age}.`);
  };

  const handleCreateVariantForAge = async (age: number) => {
    if (!activeChar || !newVariantNameInput.trim()) return;
    const res = await createAgeAppearanceVariant(
      activeChar.id,
      age,
      newVariantNameInput.trim(),
      { bookId: activeBook?.id }
    );
    setNewVariantNameInput('');
    setSelectedViewAge(age);
    setSelectedVariantId(res.variantId);
    if (activeBook) {
      const refreshedBook = await assetRepository.getBook(activeBook.id);
      if (refreshedBook && onBookUpdated) {
        await onBookUpdated(refreshedBook);
      }
    }
    await onRefresh();
    setStatusMessage(`Created Age ${age} appearance "${res.variantId}". Upload sprites for it below.`);
  };

  const openUploadExpressionModal = (
    charId: string,
    age: number | null,
    variantId?: string
  ) => {
    setTargetCharIdForExpr(charId);
    setTargetExprAge(age);
    setTargetExprVariantId(variantId);
    setExprSlug('neutral');
    setExprLabel('Neutral');
    setPendingSpriteBlob(null);
    setPendingSpritePreviewUrl(null);
    setIsExprModalOpen(true);
  };

  const sampleBg = backgrounds.find((b) => b.id === sampleBgId) || backgrounds[0];
  const sampleBgUrl = sampleBg ? bgUrls[sampleBg.id] : null;
  const activeCharSummary = activeChar ? rosterSummaries.get(activeChar.id) : undefined;

  return (
    <div className="space-y-4">
      {/* Inline Status / Error Feedback */}
      {statusMessage && (
        <div className="px-4 py-2.5 bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-xs rounded-lg flex items-center justify-between">
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="p-0.5 hover:text-emerald-100 cursor-pointer"
            aria-label="Dismiss status message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="px-4 py-2.5 bg-red-950/60 border border-red-800/80 text-red-300 text-xs rounded-lg flex items-center justify-between">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="p-0.5 hover:text-red-100 cursor-pointer"
            aria-label="Dismiss error message"
          >
            <X className="w-4 h-4" />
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

      {/* Two-Panel Character Library & Asset Management Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(320px,38%)_minmax(0,1fr)] gap-5 items-start">
        {/* LEFT PANEL: Character Library Roster (38% width on desktop) */}
        <section
          aria-label="Character Library"
          className={`${
            mobilePanelView === 'details' ? 'hidden lg:flex' : 'flex'
          } flex-col rounded-xl bg-slate-900/80 border border-slate-800 overflow-hidden lg:sticky lg:top-6`}
        >
          {/* Left Panel Header */}
          <div className="p-4 border-b border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <h2 className="text-base font-semibold text-slate-100 truncate">
                    Character Library
                  </h2>
                  <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
                    {characters.length}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                  {activeBook
                    ? `Active book: ${activeBook.title}`
                    : 'All registered characters & sprites'}
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateCharacterModal}
                className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Character
              </button>
            </div>

            {/* Search Input & Sort Row */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search characters, aliases, IDs..."
                  aria-label="Search characters"
                  className="w-full pl-8 pr-7 py-1.5 bg-slate-950 border border-slate-800 focus:border-amber-500/60 focus:outline-none rounded-lg text-xs text-slate-100 placeholder:text-slate-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="relative shrink-0">
                <ArrowUpDown className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as CharacterSortMode)}
                  aria-label="Sort characters"
                  className="pl-6 pr-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 cursor-pointer focus:outline-none focus:border-amber-500/60"
                >
                  <option value="alphabetical">A–Z</option>
                  <option value="recently_used">Recently Used</option>
                  <option value="recently_added">Recently Added</option>
                </select>
              </div>
            </div>

            {/* Compact Category Filter Bar */}
            <div className="flex flex-wrap gap-1">
              {CHARACTER_CATEGORY_OPTIONS.map((opt) => {
                const count = categoryCounts[opt.id];
                const isSelected = categoryFilter === opt.id;
                if (opt.id !== 'all' && count === 0 && !isSelected) return null;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setCategoryFilter(opt.id)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                      isSelected
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/50'
                        : 'bg-slate-950/60 text-slate-400 border-slate-800 hover:text-slate-200 hover:border-slate-700'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="ml-1 text-[10px] opacity-75 tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Character Roster List */}
          <div className="p-2.5 space-y-1.5 max-h-[640px] lg:max-h-[calc(100vh-260px)] overflow-y-auto novelcraft-dialogue-scroll">
            {characters.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-3">
                <User className="w-8 h-8 text-slate-600 mx-auto" />
                <div>
                  <p className="text-xs font-medium text-slate-300">No characters registered yet</p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Register a character to upload expressions and age appearances.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateCharacterModal}
                  className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add First Character
                </button>
              </div>
            ) : filteredAndSortedCharacters.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-2.5">
                <p className="text-xs font-medium text-slate-300">
                  No characters match your current search or filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('all');
                  }}
                  className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-md border border-slate-700 cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              filteredAndSortedCharacters.map((char) => {
                const summary = rosterSummaries.get(char.id)!;
                const isSelected = char.id === activeChar?.id;
                const thumbUrl = summary.previewBlobId
                  ? blobUrlsById[summary.previewBlobId]
                  : undefined;

                return (
                  <button
                    key={char.id}
                    type="button"
                    onClick={() => {
                      setSelectedCharId(char.id);
                      setMobilePanelView('details');
                      setPreviewExpression(
                        char.defaultExpression ||
                          Object.keys(char.expressions || {})[0] ||
                          'neutral'
                      );
                    }}
                    className={`w-full text-left p-2.5 rounded-lg border transition-colors flex items-center gap-3 cursor-pointer ${
                      isSelected
                        ? 'bg-slate-800/95 border-amber-500/70 ring-1 ring-amber-500/20'
                        : 'bg-slate-950/50 border-slate-800/80 hover:bg-slate-800/50 hover:border-slate-700'
                    }`}
                  >
                    {/* Thumbnail */}
                    <div className="w-11 h-14 rounded-md bg-slate-900 border border-slate-800 overflow-hidden shrink-0 flex items-end justify-center">
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={char.name}
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-600">
                          <User className="w-5 h-5" />
                        </div>
                      )}
                    </div>

                    {/* Text Summary */}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm font-semibold truncate ${
                            isSelected ? 'text-amber-300' : 'text-slate-100'
                          }`}
                        >
                          {char.name}
                        </span>
                        {summary.activeAgeLabel && (
                          <span
                            className={`text-[11px] font-mono tabular-nums shrink-0 ${
                              summary.activeAgeStatus === 'missing_sprite' ||
                              summary.activeAgeStatus === 'review_needed'
                                ? 'text-amber-300/90'
                                : 'text-slate-400'
                            }`}
                          >
                            {summary.activeAgeLabel}
                          </span>
                        )}
                      </div>

                      {summary.disambiguation.disambiguator && (
                        <p className="text-[11px] text-slate-300/90 truncate">
                          {summary.disambiguation.isDuplicateName && (
                            <span className="font-mono text-amber-300 mr-1">
                              [{char.id}]
                            </span>
                          )}
                          {char.role ||
                            (summary.disambiguation.isDuplicateName
                              ? summary.disambiguation.scopeLabel
                              : '')}
                        </p>
                      )}

                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
                        <span className="truncate">
                          {summary.totalStoredExpressionCount} expression
                          {summary.totalStoredExpressionCount === 1 ? '' : 's'}
                          {summary.ageCount > 0 &&
                            ` · ${summary.ageCount} age${summary.ageCount === 1 ? '' : 's'}`}
                          {summary.hasMultipleAppearances && ' · Multi-look'}
                          {char.bookId && char.isShared === false && ' · Book-only'}
                        </span>
                        <ChevronRight
                          className={`w-3.5 h-3.5 shrink-0 lg:hidden ${
                            isSelected ? 'text-amber-400' : 'text-slate-600'
                          }`}
                        />
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* RIGHT PANEL: Character Details & Asset Editor (62% width on desktop) */}
        <section
          aria-label="Character Details and Asset Editor"
          className={`${
            mobilePanelView === 'roster' ? 'hidden lg:block' : 'block'
          } min-w-0 space-y-5`}
        >
          {/* Mobile Back Header */}
          <div className="lg:hidden flex items-center justify-between pb-1">
            <button
              type="button"
              onClick={() => setMobilePanelView('roster')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Character Library
            </button>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums">
              {characters.length} total
            </span>
          </div>

          {activeChar ? (
            (() => {
              const bookState = getBookCharacterAgeState(activeBook, activeChar, books);
              const numericAge =
                bookState.currentAge !== undefined
                  ? bookState.currentAge
                  : parseNumericAge(activeChar.age);
              const sortedAges = getSortedAppearanceAges(activeChar);
              const ageEntries = getAgeAppearanceEntries(activeChar);
              const isPendingAge = hasPendingAgeAppearanceNotification(
                activeChar,
                activeBook,
                books
              );

              const activeAgeEntry =
                typeof selectedViewAge === 'number'
                  ? activeChar.ageAppearances?.[String(selectedViewAge)]
                  : undefined;
              const entryVariants = getAppearanceVariantsForAge(activeAgeEntry);
              const activeVariant = activeAgeEntry
                ? entryVariants.find((v) => v.id === selectedVariantId) ||
                  resolveActiveVariantForAgeEntry(
                    activeAgeEntry,
                    selectedViewAge === bookState.currentAge
                      ? bookState.activeAppearanceId
                      : undefined
                  ) ||
                  entryVariants[0]
                : undefined;

              const scopedExprInfo = getScopedExpressionsForSelection(
                activeChar,
                selectedViewAge,
                activeVariant?.id || selectedVariantId
              );
              const displayedExprs = scopedExprInfo.expressions;
              const displayedDefaultExpr = scopedExprInfo.defaultExpression;
              const displayedOutfits =
                activeVariant?.outfits || activeAgeEntry?.outfits || undefined;

              const overviewOutfitReq = shouldIgnoreLegacyStaleOutfit(activeChar, activeBook, undefined, books)
                ? DEFAULT_OUTFIT_SENTINEL
                : bookState.activeOutfitId;
              const overviewResolution = resolveCharacterSpriteForStage(
                activeChar,
                undefined,
                overviewOutfitReq,
                { book: activeBook, allBooks: books }
              );
              const overviewPortraitUrl = overviewResolution.imageBlobId
                ? blobUrlsById[overviewResolution.imageBlobId]
                : undefined;
              const overviewCategoryLabel =
                CHARACTER_CATEGORY_OPTIONS.find(
                  (opt) => opt.id === activeCharSummary?.category
                )?.label || 'Other Characters';

              return (
                <>
                  {/* SECTION A: Character Overview */}
                  <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                      {/* Portrait Thumbnail */}
                      <div className="shrink-0">
                        {overviewPortraitUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxPreview({
                                title: activeChar.name,
                                subtitle:
                                  overviewResolution.displayAppearanceAge !== null
                                    ? `Age ${overviewResolution.displayAppearanceAge} · ${overviewResolution.expressionUsed || 'default'}`
                                    : overviewResolution.expressionUsed || 'default',
                                url: overviewPortraitUrl,
                              })
                            }
                            className="w-24 h-32 rounded-xl border border-slate-700 overflow-hidden flex items-end justify-center relative group cursor-pointer"
                            style={CHECKERBOARD_STYLE}
                            title="Click to enlarge character portrait"
                          >
                            <img
                              src={overviewPortraitUrl}
                              alt={activeChar.name}
                              className="max-h-full max-w-full object-contain"
                            />
                            <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-[11px] text-slate-100 font-medium gap-1">
                              <Eye className="w-3.5 h-3.5" />
                              Preview
                            </span>
                          </button>
                        ) : (
                          <div className="w-24 h-32 rounded-xl border border-dashed border-slate-700 bg-slate-950/70 flex flex-col items-center justify-center p-2 text-center gap-1.5">
                            <User className="w-6 h-6 text-slate-600" />
                            <span className="text-[10px] text-slate-400 leading-tight">
                              {overviewResolution.reason === 'ambiguous_review'
                                ? 'Confirm book age'
                                : numericAge !== undefined
                                ? `Age ${numericAge} unset`
                                : 'No portrait'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setAppearanceModalState({
                                  char: activeChar,
                                  targetAge: numericAge ?? 12,
                                })
                              }
                              className="text-[10px] text-amber-300 hover:text-amber-200 underline cursor-pointer"
                            >
                              Initialize
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Identity & Actions */}
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <h3 className="text-lg font-semibold text-slate-100 truncate">
                                {activeChar.name}
                              </h3>
                              <code className="text-xs font-mono text-amber-300 bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">
                                {activeChar.id}
                              </code>
                            </div>

                            {activeCharSummary?.disambiguation.isDuplicateName && (
                              <p className="text-[11px] text-amber-300 flex items-center gap-1.5">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                Separate record with identical display name — identified uniquely by ID{' '}
                                <span className="font-mono">{activeChar.id}</span> (
                                {activeCharSummary.disambiguation.scopeLabel}).
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 tabular-nums">
                              <span>{overviewCategoryLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {activeChar.bookId && activeChar.isShared === false
                                  ? activeCharSummary?.disambiguation.scopeLabel || 'Book-Scoped'
                                  : 'Shared across books'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="text-slate-200 font-medium">
                                {activeBook
                                  ? `Book Age: ${
                                      bookState.ageStatus === 'ambiguous_review'
                                        ? 'Confirm needed'
                                        : numericAge !== undefined
                                        ? numericAge
                                        : 'Unspecified'
                                    }`
                                  : `Age: ${numericAge ?? 'Unspecified'}`}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {Object.keys(displayedExprs).length} expression
                                {Object.keys(displayedExprs).length === 1 ? '' : 's'} in current view
                              </span>
                            </div>
                          </div>

                          {/* Header Actions */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditCharacterModal(activeChar)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                              Edit Profile
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                stagePreviewSectionRef.current?.scrollIntoView({
                                  behavior: 'smooth',
                                  block: 'nearest',
                                })
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                            >
                              <Layers className="w-3.5 h-3.5 text-cyan-400" />
                              Stage Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => requestDeleteCharacter(activeChar)}
                              className="p-1.5 rounded-lg bg-slate-950 hover:bg-red-950/50 text-slate-400 hover:text-red-300 border border-slate-800 hover:border-red-800/60 transition-colors cursor-pointer"
                              title="Delete character"
                              aria-label={`Delete ${activeChar.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Real Stored Metadata Only */}
                        <div className="space-y-1 text-xs">
                          {activeChar.role && (
                            <p className="text-slate-300">
                              <span className="text-slate-500">Role:</span> {activeChar.role}
                            </p>
                          )}
                          {activeChar.appearance && (
                            <p className="text-slate-300">
                              <span className="text-slate-500">Appearance:</span>{' '}
                              {activeChar.appearance}
                            </p>
                          )}
                          {activeChar.description ? (
                            <p className="text-slate-400 leading-relaxed">
                              {activeChar.description}
                            </p>
                          ) : (
                            <p className="text-slate-500 italic">
                              No description added.{' '}
                              <button
                                type="button"
                                onClick={() => openEditCharacterModal(activeChar)}
                                className="text-amber-300 hover:text-amber-200 underline not-italic cursor-pointer"
                              >
                                Add profile notes
                              </button>
                            </p>
                          )}

                          {((activeChar.aliases && activeChar.aliases.length > 0) ||
                            (activeChar.tags && activeChar.tags.length > 0)) && (
                            <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                              {activeChar.aliases && activeChar.aliases.length > 0 && (
                                <span>
                                  <span className="text-slate-500">Aliases:</span>{' '}
                                  <span className="text-amber-300/90">
                                    {activeChar.aliases.join(', ')}
                                  </span>
                                </span>
                              )}
                              {activeChar.tags && activeChar.tags.length > 0 && (
                                <span>
                                  <span className="text-slate-500">Tags:</span>{' '}
                                  <span className="font-mono text-slate-300">
                                    {activeChar.tags.map((t) => `#${t}`).join(' ')}
                                  </span>
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Player-only Visibility Section (purely visual per-book setting) */}
                  {isSelectedCharPlayer && (
                    <div
                      data-testid="player-visibility-section"
                      className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                        <div>
                          <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                            {displayPlayerSprite ? (
                              <Eye className="w-4 h-4 text-amber-400" />
                            ) : (
                              <EyeOff className="w-4 h-4 text-slate-400" />
                            )}
                            Visibility
                            {activeBook && (
                              <span className="text-xs font-normal text-amber-300">
                                · {activeBook.title}
                              </span>
                            )}
                          </h4>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Controls whether the player character sprite is rendered on stage in Normal Play and Focus Mode for this book.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 p-3 rounded-lg bg-slate-950/70 border border-slate-800/90">
                        <div className="min-w-0 space-y-0.5">
                          <label
                            htmlFor="display-player-sprite-toggle"
                            className="block text-xs font-medium text-slate-100 cursor-pointer"
                          >
                            Display player sprite
                          </label>
                          <p className="text-[11px] text-slate-400 leading-relaxed">
                            {activeBook
                              ? displayPlayerSprite
                                ? 'The player sprite is visible on stage during story play.'
                                : 'The player sprite is hidden in Normal Play and Focus Mode with no empty slot. Protagonist identity, dialogue, speaker attribution, voice, Story Memory, and interactions remain active.'
                              : 'Select an active book to configure per-book player sprite visibility.'}
                          </p>
                        </div>

                        <button
                          id="display-player-sprite-toggle"
                          data-testid="toggle-display-player-sprite"
                          type="button"
                          role="switch"
                          aria-checked={displayPlayerSprite}
                          aria-label="Display player sprite"
                          disabled={!activeBook}
                          onClick={() => void handleToggleDisplayPlayerSprite(!displayPlayerSprite)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400/60 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                            displayPlayerSprite
                              ? 'bg-amber-500 border-amber-400'
                              : 'bg-slate-800 border-slate-700'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                              displayPlayerSprite ? 'translate-x-5' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* SECTION B: Age-Specific Appearances */}
                  <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-indigo-400" />
                          Age-Specific Appearances
                          {activeBook && (
                            <span className="text-xs font-normal text-amber-300">
                              · {activeBook.title}
                            </span>
                          )}
                        </h4>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Each age keeps its own isolated expressions and outfits. Active age selection is saved per book.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setAppearanceModalState({
                            char: activeChar,
                            targetAge:
                              bookState.pendingAppearanceAge ??
                              numericAge ??
                              (sortedAges[sortedAges.length - 1] !== undefined
                                ? sortedAges[sortedAges.length - 1] + 1
                                : 12),
                            variantId:
                              typeof selectedViewAge === 'number'
                                ? selectedVariantId
                                : undefined,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Age Appearance
                      </button>
                    </div>

                    {/* Book Age Status & Quick Controls */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end p-3 rounded-lg bg-slate-950/70 border border-slate-800/90 text-xs">
                      <div className="sm:col-span-3">
                        <span className="text-[11px] text-slate-400 block">
                          {activeBook ? `Age in "${activeBook.title}"` : 'Current Age'}
                        </span>
                        <span className="text-sm font-semibold text-slate-100 font-mono tabular-nums">
                          {bookState.ageStatus === 'ambiguous_review'
                            ? 'Confirm Age'
                            : numericAge !== undefined
                            ? `Age ${numericAge}`
                            : 'Unspecified'}
                        </span>
                      </div>
                      <div className="sm:col-span-3">
                        <span className="text-[11px] text-slate-400 block">
                          Displayed Sprite Age
                        </span>
                        <span
                          className={`text-sm font-semibold font-mono tabular-nums ${
                            bookState.ageStatus === 'ambiguous_review' ||
                            (numericAge !== undefined &&
                              bookState.currentAppearanceAge !== undefined &&
                              numericAge !== bookState.currentAppearanceAge)
                              ? 'text-amber-300'
                              : 'text-emerald-300'
                          }`}
                        >
                          {bookState.ageStatus === 'ambiguous_review'
                            ? 'Pending'
                            : bookState.currentAppearanceAge !== undefined
                            ? `Age ${bookState.currentAppearanceAge}`
                            : numericAge !== undefined
                            ? `Age ${numericAge} (Base)`
                            : 'Base'}
                        </span>
                      </div>
                      <div className="sm:col-span-6">
                        <label className="text-[11px] text-slate-400 block mb-1">
                          When Aging Without New Sprite
                        </label>
                        <select
                          value={bookState.ageProgressionPolicy || 'require_new'}
                          onChange={(e) =>
                            handleChangeAgePolicy(e.target.value as AgeProgressionPolicy)
                          }
                          className="w-full bg-slate-900 border border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-slate-100"
                        >
                          <option value="require_new">
                            Require new sprite (silhouette placeholder)
                          </option>
                          <option value="keep_previous">Keep previous age sprite</option>
                          <option value="ask">Ask user on age change</option>
                        </select>
                      </div>

                      <div className="sm:col-span-12 pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-slate-400">
                          {activeBook ? `Set Age (${activeBook.title}):` : 'Set Age:'}
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={999}
                          value={quickAgeInput}
                          onChange={(e) => setQuickAgeInput(e.target.value)}
                          placeholder="e.g. 12"
                          className="w-20 px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-100 font-mono tabular-nums"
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
                          className="px-2.5 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs text-amber-300 font-medium cursor-pointer tabular-nums"
                        >
                          +1 Year ({(numericAge ?? 11) + 1})
                        </button>
                        {(activeChar.birthYear !== undefined || activeChar.birthDate) && (
                          <span className="text-[11px] text-slate-400 ml-auto font-mono">
                            Born: {activeChar.birthDate || activeChar.birthYear}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Ambiguous Shared-Character Age Review Banner */}
                    {bookState.ageStatus === 'ambiguous_review' && activeBook && (
                      <div className="p-3 rounded-lg bg-amber-950/50 border border-amber-500/60 space-y-2">
                        <p className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                          {formatAgeAppearanceNotification(activeChar, activeBook, books)}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {sortedAges.map((ageOpt) => (
                            <button
                              key={ageOpt}
                              type="button"
                              onClick={() => handleApplyQuickAge(ageOpt)}
                              className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] cursor-pointer"
                            >
                              Use Age {ageOpt} in This Book
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Pending Age Appearance Notification */}
                    {isPendingAge && bookState.ageStatus !== 'ambiguous_review' && (
                      <div className="p-3 rounded-lg bg-indigo-950/60 border border-indigo-500/50 space-y-2">
                        <p className="text-xs font-semibold text-indigo-200 flex items-center gap-1.5">
                          <AlertCircle className="w-4 h-4 text-indigo-400 shrink-0" />
                          {formatAgeAppearanceNotification(activeChar, activeBook, books)}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setAppearanceModalState({
                                char: activeChar,
                                targetAge:
                                  bookState.pendingAppearanceAge ?? numericAge ?? 12,
                              })
                            }
                            className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] cursor-pointer"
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

                    {/* Visual Age Appearance Cards */}
                    {ageEntries.length > 0 || Object.keys(activeChar.expressions || {}).length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                        {ageEntries.map((entry) => {
                          const isSelected = selectedViewAge === entry.age;
                          const isActiveInBook =
                            bookState.ageStatus !== 'ambiguous_review' &&
                            bookState.currentAppearanceAge === entry.age;
                          const variants = getAppearanceVariantsForAge(entry);
                          const defVar =
                            resolveActiveVariantForAgeEntry(
                              entry,
                              entry.age === bookState.currentAge
                                ? bookState.activeAppearanceId
                                : undefined
                            ) || variants[0];
                          const previewExprKey =
                            defVar?.defaultExpression ||
                            Object.keys(defVar?.expressions || entry.expressions || {})[0];
                          const previewBlobId =
                            (previewExprKey &&
                              (defVar?.expressions?.[previewExprKey]?.blobId ||
                                entry.expressions?.[previewExprKey]?.blobId)) ||
                            Object.values(defVar?.expressions || entry.expressions || {})[0]?.blobId;
                          const thumbUrl = previewBlobId
                            ? blobUrlsById[previewBlobId]
                            : undefined;
                          const exprCount = Object.keys(
                            defVar?.expressions || entry.expressions || {}
                          ).length;

                          return (
                            <div
                              key={entry.age}
                              className={`p-3 rounded-lg border transition-colors flex flex-col justify-between gap-2.5 ${
                                isSelected
                                  ? 'bg-slate-800/80 border-amber-500/70 ring-1 ring-amber-500/20'
                                  : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedViewAge(entry.age);
                                  setSelectedVariantId(
                                    defVar?.id || entry.defaultVariantId || 'default'
                                  );
                                }}
                                className="flex items-start gap-3 text-left cursor-pointer w-full"
                              >
                                <div className="w-12 h-16 rounded-md bg-slate-900 border border-slate-800 overflow-hidden shrink-0 flex items-end justify-center">
                                  {thumbUrl ? (
                                    <img
                                      src={thumbUrl}
                                      alt={`${activeChar.name} Age ${entry.age}`}
                                      className="max-h-full max-w-full object-contain"
                                    />
                                  ) : (
                                    <User className="w-5 h-5 text-slate-600 mb-3" />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="text-xs font-semibold text-slate-100 truncate">
                                      {entry.label || `Age ${entry.age}`}
                                    </span>
                                    {isActiveInBook && (
                                      <span className="text-[10px] font-semibold text-emerald-300 shrink-0">
                                        Active
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                                    Age {entry.age} · {exprCount} expr
                                    {variants.length > 1 ? ` · ${variants.length} looks` : ''}
                                  </p>
                                  {entry.appearanceDescription && (
                                    <p className="text-[11px] text-slate-400 truncate">
                                      {entry.appearanceDescription}
                                    </p>
                                  )}
                                </div>
                              </button>

                              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAppearanceModalState({
                                      char: activeChar,
                                      targetAge: entry.age,
                                      variantId: defVar?.id,
                                    })
                                  }
                                  className="text-slate-300 hover:text-amber-300 cursor-pointer"
                                >
                                  Edit / Upload
                                </button>
                                {activeBook && !isActiveInBook ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSelectAppearanceForActiveBook(
                                        entry.age,
                                        defVar?.id || entry.defaultVariantId || 'default'
                                      )
                                    }
                                    className="text-emerald-300 hover:text-emerald-200 font-medium cursor-pointer"
                                  >
                                    Use in Book
                                  </button>
                                ) : (
                                  <span className="text-slate-500">
                                    {isSelected ? 'Inspecting' : 'Click to view'}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {Object.keys(activeChar.expressions || {}).length > 0 && (
                          <div
                            className={`p-3 rounded-lg border transition-colors flex flex-col justify-between gap-2.5 ${
                              selectedViewAge === 'base'
                                ? 'bg-slate-800/80 border-amber-500/70 ring-1 ring-amber-500/20'
                                : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedViewAge('base');
                                setSelectedVariantId(undefined);
                              }}
                              className="flex items-start gap-3 text-left cursor-pointer w-full"
                            >
                              <div className="w-12 h-16 rounded-md bg-slate-900 border border-slate-800 overflow-hidden shrink-0 flex items-end justify-center">
                                {(() => {
                                  const firstBase =
                                    activeChar.expressions[activeChar.defaultExpression] ||
                                    Object.values(activeChar.expressions)[0];
                                  const url = firstBase?.blobId
                                    ? blobUrlsById[firstBase.blobId]
                                    : undefined;
                                  return url ? (
                                    <img
                                      src={url}
                                      alt={`${activeChar.name} Base`}
                                      className="max-h-full max-w-full object-contain"
                                    />
                                  ) : (
                                    <User className="w-5 h-5 text-slate-600 mb-3" />
                                  );
                                })()}
                              </div>
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <span className="text-xs font-semibold text-slate-100 block">
                                  Base Sprites
                                </span>
                                <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                                  {Object.keys(activeChar.expressions || {}).length} expr
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Unaged / fallback expression set
                                </p>
                              </div>
                            </button>
                            <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                              <button
                                type="button"
                                onClick={() => openUploadExpressionModal(activeChar.id, null)}
                                className="text-slate-300 hover:text-amber-300 cursor-pointer"
                              >
                                Upload Base Sprite
                              </button>
                              <span className="text-slate-500">
                                {selectedViewAge === 'base' ? 'Inspecting' : 'Click to view'}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="p-5 rounded-lg border border-dashed border-slate-800 text-center space-y-2">
                        <p className="text-xs text-slate-400">
                          No age-specific appearances configured yet for {activeChar.name}.
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            setAppearanceModalState({
                              char: activeChar,
                              targetAge: numericAge ?? 12,
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-amber-400" />
                          Create Age Appearance
                        </button>
                      </div>
                    )}

                    {/* Variants / Looks for Currently Selected Age */}
                    {typeof selectedViewAge === 'number' && activeAgeEntry && (
                      <div className="pt-3 border-t border-slate-800 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-300 tabular-nums">
                            Age {selectedViewAge} Appearance Variants ({entryVariants.length || 1})
                          </span>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={newVariantNameInput}
                              onChange={(e) => setNewVariantNameInput(e.target.value)}
                              placeholder="New look e.g. Winter Coat"
                              className="px-2.5 py-1 bg-slate-950 border border-slate-700 rounded-md text-xs text-slate-200 w-44"
                            />
                            <button
                              type="button"
                              disabled={!newVariantNameInput.trim()}
                              onClick={() => handleCreateVariantForAge(selectedViewAge)}
                              className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs text-amber-300 font-medium cursor-pointer"
                            >
                              + Add Look
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {entryVariants.map((variant) => {
                            const isVarSelected = activeVariant?.id === variant.id;
                            const isDefaultForAge =
                              (activeAgeEntry.defaultVariantId || entryVariants[0]?.id) ===
                              variant.id;
                            const isActiveInThisBook =
                              Boolean(activeBook) &&
                              bookState.ageStatus !== 'ambiguous_review' &&
                              bookState.currentAppearanceAge === selectedViewAge &&
                              (bookState.activeAppearanceId
                                ? bookState.activeAppearanceId === variant.id
                                : isDefaultForAge);

                            return (
                              <div
                                key={variant.id}
                                className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-2.5 ${
                                  isVarSelected
                                    ? 'bg-slate-800 border-amber-500/70 text-slate-100'
                                    : 'bg-slate-950 border-slate-800 text-slate-300'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => setSelectedVariantId(variant.id)}
                                  className="font-medium hover:text-amber-300 cursor-pointer flex items-center gap-1.5"
                                >
                                  <span>{variant.name}</span>
                                  <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                                    ({Object.keys(variant.expressions || {}).length})
                                  </span>
                                </button>

                                {isDefaultForAge && (
                                  <span className="text-[10px] font-semibold text-indigo-300">
                                    Default
                                  </span>
                                )}
                                {isActiveInThisBook && (
                                  <span className="text-[10px] font-semibold text-emerald-300">
                                    Active in Book
                                  </span>
                                )}
                                {!isDefaultForAge && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSetDefaultVariant(selectedViewAge, variant.id)
                                    }
                                    className="text-[11px] text-indigo-300 hover:text-indigo-200 underline cursor-pointer"
                                  >
                                    Set Default
                                  </button>
                                )}
                                {activeBook && !isActiveInThisBook && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSelectAppearanceForActiveBook(
                                        selectedViewAge,
                                        variant.id
                                      )
                                    }
                                    className="text-[11px] text-emerald-300 hover:text-emerald-200 underline cursor-pointer"
                                  >
                                    Use in Book
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* SECTION C: Facial Expressions Grid (Scoped strictly to selected age/variant or base) */}
                  <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                          <Smile className="w-4 h-4 text-amber-400" />
                          <span>
                            {scopedExprInfo.scopeLabel} — Facial Expressions
                          </span>
                          <span className="text-xs font-mono text-slate-400 tabular-nums">
                            ({Object.keys(displayedExprs).length})
                          </span>
                        </h4>
                        {(activeVariant?.appearanceDescription ||
                          activeAgeEntry?.appearanceDescription) && (
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            {activeVariant?.appearanceDescription ||
                              activeAgeEntry?.appearanceDescription}
                          </p>
                        )}
                      </div>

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
                              variantId: activeVariant?.id,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                          Age / Outfit Wizard
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openUploadExpressionModal(
                              activeChar.id,
                              typeof selectedViewAge === 'number' ? selectedViewAge : null,
                              typeof selectedViewAge === 'number'
                                ? activeVariant?.id
                                : undefined
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Expression
                        </button>
                      </div>
                    </div>

                    {Object.keys(displayedExprs).length === 0 ? (
                      <div className="p-8 border border-dashed border-slate-800 rounded-xl text-center space-y-3">
                        <ImageIcon className="w-7 h-7 text-slate-600 mx-auto" />
                        <div>
                          <p className="text-xs font-medium text-slate-300">
                            No expression sprites uploaded for {scopedExprInfo.scopeLabel}.
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Upload a sprite explicitly for this appearance (sprites from other ages or characters are never substituted).
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            openUploadExpressionModal(
                              activeChar.id,
                              typeof selectedViewAge === 'number' ? selectedViewAge : null,
                              typeof selectedViewAge === 'number'
                                ? activeVariant?.id
                                : undefined
                            )
                          }
                          className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Upload First Expression
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
                        {(
                          Object.entries(displayedExprs || {}) as [
                            string,
                            CharacterExpression
                          ][]
                        ).map(([slug, expr]) => {
                          const url =
                            (expr.blobId && blobUrlsById[expr.blobId]) ||
                            (typeof selectedViewAge === 'number' && activeAgeEntry
                              ? (activeVariant &&
                                  spriteUrls[
                                    `${activeChar.id}_age_${selectedViewAge}_var_${activeVariant.id}_${slug}`
                                  ]) ||
                                spriteUrls[
                                  `${activeChar.id}_age_${selectedViewAge}_${slug}`
                                ]
                              : spriteUrls[`${activeChar.id}_${slug}`]);
                          const isDefault = displayedDefaultExpr === slug;
                          const isCurrentlyPreviewed = previewExpression === slug;

                          return (
                            <div
                              key={slug}
                              className={`rounded-lg border p-2.5 transition-colors flex flex-col justify-between gap-2 ${
                                isCurrentlyPreviewed
                                  ? 'border-amber-500/70 bg-slate-800/80 ring-1 ring-amber-500/20'
                                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                              }`}
                            >
                              {/* Preview Thumbnail */}
                              <div
                                onClick={() => setPreviewExpression(slug)}
                                className="w-full aspect-[3/4] rounded-md overflow-hidden flex items-end justify-center relative select-none cursor-pointer group"
                                style={CHECKERBOARD_STYLE}
                              >
                                {url ? (
                                  <img
                                    src={url}
                                    alt={expr.label || slug}
                                    className="max-h-full max-w-full object-contain pointer-events-none"
                                  />
                                ) : (
                                  <div className="p-3 text-center space-y-1.5">
                                    <AlertCircle className="w-5 h-5 text-slate-500 mx-auto" />
                                    <p className="text-[10px] text-slate-400">
                                      Sprite missing
                                    </p>
                                  </div>
                                )}

                                {isDefault && (
                                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-bold tracking-wide">
                                    DEFAULT
                                  </span>
                                )}

                                {url && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPreviewExpression(slug);
                                      setLightboxPreview({
                                        title: `${activeChar.name} — ${expr.label || slug}`,
                                        subtitle: `${scopedExprInfo.scopeLabel} · slug: ${slug}`,
                                        url,
                                      });
                                    }}
                                    className="absolute top-1.5 right-1.5 p-1 rounded bg-slate-950/80 text-slate-200 opacity-0 group-hover:opacity-100 transition-opacity border border-slate-700 cursor-pointer"
                                    title="Enlarge expression preview"
                                    aria-label={`Preview ${expr.label || slug}`}
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              {/* Label & Slug */}
                              <div className="min-w-0">
                                <p
                                  className="text-xs font-semibold text-slate-100 truncate"
                                  title={expr.label || slug}
                                >
                                  {expr.label || slug}
                                </p>
                                <p className="text-[11px] font-mono text-slate-400 truncate">
                                  {slug}
                                </p>
                              </div>

                              {/* Card Actions */}
                              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-1">
                                <button
                                  type="button"
                                  disabled={isDefault}
                                  onClick={() => handleSetDefaultExpression(slug)}
                                  className={`px-1.5 py-1 rounded text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                                    isDefault
                                      ? 'text-amber-300/80 cursor-default'
                                      : 'text-slate-400 hover:text-amber-300 hover:bg-slate-800'
                                  }`}
                                  title={
                                    isDefault
                                      ? 'Current default expression'
                                      : 'Set as default expression'
                                  }
                                >
                                  <Star
                                    className={`w-3 h-3 ${isDefault ? 'fill-amber-400 text-amber-400' : ''}`}
                                  />
                                  <span>{isDefault ? 'Default' : 'Set Default'}</span>
                                </button>

                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRenameExprState({
                                        charId: activeChar.id,
                                        slug,
                                        currentLabel: expr.label || slug,
                                        age:
                                          typeof selectedViewAge === 'number'
                                            ? selectedViewAge
                                            : undefined,
                                        variantId:
                                          typeof selectedViewAge === 'number'
                                            ? activeVariant?.id || selectedVariantId
                                            : undefined,
                                      });
                                      setRenameLabelInput(expr.label || slug);
                                    }}
                                    className="p-1 text-slate-400 hover:text-slate-200 rounded hover:bg-slate-800 cursor-pointer"
                                    title="Rename expression label"
                                    aria-label={`Rename ${slug} label`}
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      requestReplaceExpression(
                                        activeChar,
                                        slug,
                                        expr,
                                        scopedExprInfo.scopeLabel
                                      )
                                    }
                                    className="p-1 text-slate-400 hover:text-cyan-300 rounded hover:bg-slate-800 cursor-pointer"
                                    title="Replace sprite image"
                                    aria-label={`Replace ${slug} sprite`}
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      requestDeleteExpression(
                                        activeChar,
                                        slug,
                                        expr,
                                        scopedExprInfo.scopeLabel
                                      )
                                    }
                                    className="p-1 text-slate-400 hover:text-red-400 rounded hover:bg-red-950/30 cursor-pointer"
                                    title="Delete expression"
                                    aria-label={`Delete ${slug} expression`}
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

                    {/* Age- & Appearance-Specific Outfits */}
                    {typeof selectedViewAge === 'number' && activeAgeEntry && (() => {
                      const outfitCatalog = getCharacterOutfitCatalog(activeChar, activeBook, books);
                      const viewDefaultOutfitId =
                        activeVariant?.defaultOutfitId || activeAgeEntry.defaultOutfitId;
                      const ignoreLegacyStale = shouldIgnoreLegacyStaleOutfit(
                        activeChar,
                        activeBook,
                        undefined,
                        books
                      );
                      return (
                        <div className="pt-4 border-t border-slate-800 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5 tabular-nums">
                                <Shirt className="w-3.5 h-3.5" />
                                Age {activeAgeEntry.age} Outfits (
                                {displayedOutfits ? Object.keys(displayedOutfits).length : 0})
                              </span>
                              <span className="text-[11px] text-slate-400">
                                Default: <strong className="text-slate-200">{viewDefaultOutfitId ? (displayedOutfits?.[viewDefaultOutfitId]?.name || viewDefaultOutfitId) : 'Base Appearance'}</strong>
                              </span>
                            </div>
                            <div className="flex items-center gap-3">
                              {viewDefaultOutfitId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSetDefaultOutfit(
                                      activeAgeEntry.age,
                                      activeVariant?.id,
                                      null
                                    )
                                  }
                                  className="text-[11px] text-slate-300 hover:text-amber-300 underline cursor-pointer"
                                >
                                  Use Base Appearance as Default
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setAppearanceModalState({
                                    char: activeChar,
                                    targetAge: activeAgeEntry.age,
                                    variantId: activeVariant?.id,
                                    outfitMode: true,
                                  })
                                }
                                className="text-xs text-indigo-300 hover:text-indigo-200 flex items-center gap-1 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                Add Outfit
                              </button>
                            </div>
                          </div>

                          {displayedOutfits && Object.keys(displayedOutfits).length > 0 ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {(Object.values(displayedOutfits) as AgeOutfitAsset[]).map((outfit) => {
                                const inferred = inferOutfitCategoryAndTags(outfit);
                                const isOutfitDefault =
                                  viewDefaultOutfitId === outfit.id ||
                                  (!viewDefaultOutfitId && Boolean(outfit.isDefault));
                                const isOutfitWornInBook =
                                  !ignoreLegacyStale &&
                                  bookState.activeOutfitId === outfit.id &&
                                  bookState.currentAppearanceAge === activeAgeEntry.age;
                                const isEditingThis =
                                  editingOutfit?.outfitId === outfit.id &&
                                  editingOutfit?.age === activeAgeEntry.age;

                                return (
                                  <div
                                    key={outfit.id}
                                    className={`p-3 rounded-lg border text-xs space-y-2 ${
                                      isOutfitWornInBook
                                        ? 'bg-indigo-950/50 border-indigo-500/80 text-indigo-100'
                                        : isOutfitDefault
                                        ? 'bg-amber-950/20 border-amber-500/50 text-slate-200'
                                        : 'bg-slate-950 border-slate-800 text-slate-300'
                                    }`}
                                  >
                                    {isEditingThis && editingOutfit ? (
                                      <div className="space-y-2">
                                        <input
                                          type="text"
                                          value={editingOutfit.name}
                                          onChange={(e) =>
                                            setEditingOutfit({ ...editingOutfit, name: e.target.value })
                                          }
                                          className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-slate-100"
                                          placeholder="Outfit name"
                                        />
                                        <div className="grid grid-cols-2 gap-1.5">
                                          <select
                                            value={editingOutfit.category}
                                            onChange={(e) =>
                                              setEditingOutfit({
                                                ...editingOutfit,
                                                category: e.target.value as OutfitCategory,
                                              })
                                            }
                                            className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-[11px] text-slate-100"
                                          >
                                            {OUTFIT_CATEGORIES.map((cat) => (
                                              <option key={cat} value={cat}>
                                                {OUTFIT_CATEGORY_LABELS[cat]}
                                              </option>
                                            ))}
                                          </select>
                                          <input
                                            type="text"
                                            value={editingOutfit.contextTagsText}
                                            onChange={(e) =>
                                              setEditingOutfit({
                                                ...editingOutfit,
                                                contextTagsText: e.target.value,
                                              })
                                            }
                                            placeholder="Tags (comma-separated)"
                                            className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-[11px] text-slate-100"
                                          />
                                        </div>
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-[10px] text-slate-400">Seasons:</span>
                                            {STORY_SEASONS.map((season) => {
                                              const active = editingOutfit.seasons.includes(season);
                                              return (
                                                <button
                                                  key={season}
                                                  type="button"
                                                  onClick={() =>
                                                    setEditingOutfit({
                                                      ...editingOutfit,
                                                      seasons: active
                                                        ? editingOutfit.seasons.filter((s) => s !== season)
                                                        : [...editingOutfit.seasons, season],
                                                    })
                                                  }
                                                  className={`px-1.5 py-0.5 rounded text-[10px] border cursor-pointer ${
                                                    active
                                                      ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                                                      : 'bg-slate-900 border-slate-700 text-slate-400'
                                                  }`}
                                                >
                                                  {SEASON_LABELS[season]}
                                                </button>
                                              );
                                            })}
                                          </div>
                                          <div className="flex items-center justify-end gap-2">
                                            <button
                                              type="button"
                                              onClick={() => setEditingOutfit(null)}
                                              className="px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                            <button
                                              type="button"
                                              onClick={handleSaveOutfitMetadata}
                                              className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-[11px] font-medium cursor-pointer"
                                            >
                                              Save
                                            </button>
                                          </div>
                                        </div>
                                      ) : (
                                        <>
                                          <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                              <div className="flex items-center gap-2 flex-wrap">
                                                <span className="font-semibold text-indigo-200 truncate">
                                                  {outfit.name}
                                                </span>
                                                {isOutfitDefault && (
                                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                                                    · Default
                                                  </span>
                                                )}
                                                {isOutfitWornInBook && (
                                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                                                    · Wearing in Book
                                                  </span>
                                                )}
                                                {outfit.seasons && outfit.seasons.length > 0 && (
                                                  <span className="text-[10px] font-medium text-sky-300">
                                                    · {outfit.seasons.map((s) => SEASON_LABELS[s]).join(', ')}
                                                  </span>
                                                )}
                                              </div>
                                              <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                                                {OUTFIT_CATEGORY_LABELS[inferred.category]} ·{' '}
                                                {Object.keys(outfit.expressions || {}).length} expr
                                                {inferred.contextTags.length > 0
                                                  ? ` · ${inferred.contextTags.join(', ')}`
                                                  : ''}
                                              </p>
                                            </div>
                                            <div className="flex items-center gap-1 shrink-0">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setEditingOutfit({
                                                    age: activeAgeEntry.age,
                                                    variantId: activeVariant?.id,
                                                    outfitId: outfit.id,
                                                    name: outfit.name,
                                                    category: outfit.category || inferred.category,
                                                    contextTagsText: (
                                                      outfit.contextTags || inferred.contextTags
                                                    ).join(', '),
                                                    seasons: outfit.seasons || [],
                                                    description: outfit.description || '',
                                                  })
                                                }
                                                className="p-1 text-slate-400 hover:text-indigo-300 rounded hover:bg-slate-800 cursor-pointer"
                                                title="Edit outfit category, seasons & context tags"
                                                aria-label={`Edit ${outfit.name}`}
                                              >
                                                <Edit3 className="w-3 h-3" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleDeleteOutfit(
                                                    activeAgeEntry.age,
                                                    activeVariant?.id,
                                                    outfit.id,
                                                    outfit.name
                                                  )
                                                }
                                                className="p-1 text-slate-400 hover:text-red-400 rounded hover:bg-red-950/30 cursor-pointer"
                                                title="Delete outfit"
                                                aria-label={`Delete ${outfit.name}`}
                                              >
                                                <Trash2 className="w-3 h-3" />
                                              </button>
                                            </div>
                                          </div>

                                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px]">
                                            {!isOutfitDefault && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleSetDefaultOutfit(
                                                    activeAgeEntry.age,
                                                    activeVariant?.id,
                                                    outfit.id
                                                  )
                                                }
                                                className="text-amber-300 hover:text-amber-200 underline cursor-pointer"
                                              >
                                                Set Default
                                              </button>
                                            )}
                                            {activeBook && activeVariant && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleSelectAppearanceForActiveBook(
                                                    activeAgeEntry.age,
                                                    activeVariant.id,
                                                    isOutfitWornInBook ? '' : outfit.id
                                                  )
                                                }
                                                className="text-emerald-300 hover:text-emerald-200 underline cursor-pointer"
                                              >
                                                {isOutfitWornInBook
                                                  ? 'Return to Default'
                                                  : 'Wear in Book'}
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setAppearanceModalState({
                                                  char: activeChar,
                                                  targetAge: activeAgeEntry.age,
                                                  variantId: activeVariant?.id,
                                                  outfitMode: true,
                                                  outfitId: outfit.id,
                                                  outfitName: outfit.name,
                                                  outfitCategory: outfit.category || inferred.category,
                                                  outfitContextTags:
                                                    outfit.contextTags || inferred.contextTags,
                                                  outfitSeasons: outfit.seasons,
                                                })
                                              }
                                              className="text-indigo-300 hover:text-indigo-200 underline cursor-pointer"
                                            >
                                              + Expr
                                            </button>
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-[11px] text-slate-500">
                                No extra contextual outfits added for Age {activeAgeEntry.age} yet. Base expressions serve as the default appearance.
                              </p>
                            )}

                            {/* Seasonal Outfit Assignments & Optional Winter Outdoor Outerwear */}
                            {(() => {
                              const scopedSeasonalCfg =
                                activeVariant?.seasonalOutfitConfig ||
                                activeAgeEntry.seasonalOutfitConfig ||
                                activeChar.seasonalOutfitConfig;
                              const effectiveSeasonal = getEffectiveSeasonalOutfitConfig(
                                activeChar,
                                activeBook,
                                books
                              );
                              const outfitOptions = displayedOutfits
                                ? (Object.values(displayedOutfits) as AgeOutfitAsset[])
                                : [];
                              const jacketAsset =
                                scopedSeasonalCfg?.winterOuterwear?.jacket ||
                                activeChar.seasonalOutfitConfig?.winterOuterwear?.jacket;
                              const scarfAsset =
                                scopedSeasonalCfg?.winterOuterwear?.scarf ||
                                activeChar.seasonalOutfitConfig?.winterOuterwear?.scarf;
                              const jacketPreviewUrl = jacketAsset?.blobId
                                ? blobUrlsById[jacketAsset.blobId]
                                : undefined;
                              const scarfPreviewUrl = scarfAsset?.blobId
                                ? blobUrlsById[scarfAsset.blobId]
                                : undefined;

                              return (
                                <div className="mt-3 p-3 rounded-lg bg-slate-950/80 border border-slate-800 space-y-3">
                                  <div>
                                    <h4 className="text-xs font-semibold text-sky-300">
                                      Seasonal Outfits &amp; Winter Outdoor Outerwear
                                    </h4>
                                    <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                                      Automatically selected from the book&apos;s fictional date in the Time Engine. Any season left unset falls back to the character&apos;s Default Outfit.
                                    </p>
                                  </div>

                                  {/* Per-Season Outfit Assignment Grid */}
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                    {STORY_SEASONS.map((season) => {
                                      const selectedId =
                                        scopedSeasonalCfg?.seasonOutfitIds?.[season] ??
                                        effectiveSeasonal.seasonOutfitIds[season] ??
                                        '';
                                      return (
                                        <label key={season} className="block space-y-1">
                                          <span className="text-[11px] font-medium text-slate-300">
                                            {SEASON_LABELS[season]}
                                          </span>
                                          <select
                                            value={selectedId}
                                            aria-label={`${SEASON_LABELS[season]} outfit for ${activeChar.name}`}
                                            onChange={(e) =>
                                              handleAssignSeasonOutfit(
                                                season,
                                                e.target.value,
                                                activeAgeEntry.age,
                                                activeVariant?.id
                                              )
                                            }
                                            className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-[11px] text-slate-100"
                                          >
                                            <option value="">Default Outfit (Fallback)</option>
                                            {outfitOptions.map((o) => (
                                              <option key={o.id} value={o.id}>
                                                {o.name}
                                              </option>
                                            ))}
                                          </select>
                                        </label>
                                      );
                                    })}
                                  </div>

                                  {/* Optional Winter Outdoor Outerwear Overlays */}
                                  <div className="pt-2 border-t border-slate-800/80 space-y-2">
                                    <div>
                                      <span className="text-[11px] font-semibold text-slate-200">
                                        Winter Outdoor Layers (Optional)
                                      </span>
                                      <p className="text-[11px] text-slate-500 leading-snug">
                                        Layered over the character&apos;s active outfit ONLY in Winter outdoors (e.g., snowy courtyards, forest paths, city streets). Hidden indoors and in Spring, Summer, and Autumn.
                                      </p>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                      {/* Winter Jacket / Coat */}
                                      <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 flex items-center gap-2.5">
                                        <div className="w-11 h-14 rounded bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                                          {jacketPreviewUrl ? (
                                            <img
                                              src={jacketPreviewUrl}
                                              alt={`${activeChar.name} Winter Jacket`}
                                              className="w-full h-full object-contain"
                                            />
                                          ) : (
                                            <Shirt className="w-4 h-4 text-slate-600" />
                                          )}
                                        </div>
                                        <div className="min-w-0 flex-1 space-y-1">
                                          <p className="text-[11px] font-medium text-slate-200 truncate">
                                            Winter Jacket / Coat
                                          </p>
                                          <p className="text-[10px] text-slate-500">
                                            {jacketAsset ? 'Uploaded (Winter Outdoor)' : 'Not uploaded'}
                                          </p>
                                          <div className="flex items-center gap-2">
                                            <label className="text-[11px] text-sky-300 hover:text-sky-200 underline cursor-pointer">
                                              <span>{jacketAsset ? 'Replace' : 'Upload PNG'}</span>
                                              <input
                                                type="file"
                                                accept="image/png,image/webp,image/jpeg,image/svg+xml"
                                                className="hidden"
                                                onChange={(e) => {
                                                  handleUploadWinterOuterwear(
                                                    'jacket',
                                                    e.target.files,
                                                    activeAgeEntry.age,
                                                    activeVariant?.id
                                                  );
                                                  e.target.value = '';
                                                }}
                                              />
                                            </label>
                                            {jacketAsset && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleRemoveWinterOuterwear(
                                                    'jacket',
                                                    activeAgeEntry.age,
                                                    activeVariant?.id
                                                  )
                                                }
                                                className="text-[11px] text-red-400 hover:text-red-300 underline cursor-pointer"
                                              >
                                                Remove
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      </div>

                                      {/* Winter Scarf */}
                                      <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 flex items-center gap-2.5">
                                        <div className="w-11 h-14 rounded bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                                          {scarfPreviewUrl ? (
                                            <img
                                              src={scarfPreviewUrl}
                                              alt={`${activeChar.name} Winter Scarf`}
                                              className="w-full h-full object-contain"
                                            />
                                          ) : (
                                            <Shirt className="w-4 h-4 text-slate-600" />
                                          )}
                                        </div>
                                        <div className="min-w-0 flex-1 space-y-1">
                                          <p className="text-[11px] font-medium text-slate-200 truncate">
                                            Winter Scarf
                                          </p>
                                          <p className="text-[10px] text-slate-500">
                                            {scarfAsset ? 'Uploaded (Winter Outdoor)' : 'Not uploaded'}
                                          </p>
                                          <div className="flex items-center gap-2">
                                            <label className="text-[11px] text-sky-300 hover:text-sky-200 underline cursor-pointer">
                                              <span>{scarfAsset ? 'Replace' : 'Upload PNG'}</span>
                                              <input
                                                type="file"
                                                accept="image/png,image/webp,image/jpeg,image/svg+xml"
                                                className="hidden"
                                                onChange={(e) => {
                                                  handleUploadWinterOuterwear(
                                                    'scarf',
                                                    e.target.files,
                                                    activeAgeEntry.age,
                                                    activeVariant?.id
                                                  );
                                                  e.target.value = '';
                                                }}
                                              />
                                            </label>
                                            {scarfAsset && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleRemoveWinterOuterwear(
                                                    'scarf',
                                                    activeAgeEntry.age,
                                                    activeVariant?.id
                                                  )
                                                }
                                                className="text-[11px] text-red-400 hover:text-red-300 underline cursor-pointer"
                                              >
                                                Remove
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })()}

                    {/* Base-Level Winter Outerwear (for characters without Age Appearances yet) */}
                    {selectedViewAge === 'base' && (() => {
                      const baseJacket = activeChar.seasonalOutfitConfig?.winterOuterwear?.jacket;
                      const baseScarf = activeChar.seasonalOutfitConfig?.winterOuterwear?.scarf;
                      const jacketPreviewUrl = baseJacket?.blobId
                        ? blobUrlsById[baseJacket.blobId]
                        : undefined;
                      const scarfPreviewUrl = baseScarf?.blobId
                        ? blobUrlsById[baseScarf.blobId]
                        : undefined;
                      return (
                        <div className="pt-4 border-t border-slate-800 space-y-2.5">
                          <div>
                            <h4 className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                              <Shirt className="w-3.5 h-3.5" />
                              Winter Outdoor Outerwear (Base Appearance)
                            </h4>
                            <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                              Optional jacket and scarf overlays applied automatically ONLY in Winter outdoors. Add an Age Appearance above to assign full per-season outfits.
                            </p>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex items-center gap-2.5">
                              <div className="w-11 h-14 rounded bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                                {jacketPreviewUrl ? (
                                  <img
                                    src={jacketPreviewUrl}
                                    alt={`${activeChar.name} Winter Jacket`}
                                    className="w-full h-full object-contain"
                                  />
                                ) : (
                                  <Shirt className="w-4 h-4 text-slate-600" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="text-[11px] font-medium text-slate-200 truncate">
                                  Winter Jacket / Coat
                                </p>
                                <div className="flex items-center gap-2">
                                  <label className="text-[11px] text-sky-300 hover:text-sky-200 underline cursor-pointer">
                                    <span>{baseJacket ? 'Replace' : 'Upload PNG'}</span>
                                    <input
                                      type="file"
                                      accept="image/png,image/webp,image/jpeg,image/svg+xml"
                                      className="hidden"
                                      onChange={(e) => {
                                        handleUploadWinterOuterwear('jacket', e.target.files);
                                        e.target.value = '';
                                      }}
                                    />
                                  </label>
                                  {baseJacket && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveWinterOuterwear('jacket')}
                                      className="text-[11px] text-red-400 hover:text-red-300 underline cursor-pointer"
                                    >
                                      Remove
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex items-center gap-2.5">
                              <div className="w-11 h-14 rounded bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                                {scarfPreviewUrl ? (
                                  <img
                                    src={scarfPreviewUrl}
                                    alt={`${activeChar.name} Winter Scarf`}
                                    className="w-full h-full object-contain"
                                  />
                                ) : (
                                  <Shirt className="w-4 h-4 text-slate-600" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="text-[11px] font-medium text-slate-200 truncate">
                                  Winter Scarf
                                </p>
                                <div className="flex items-center gap-2">
                                  <label className="text-[11px] text-sky-300 hover:text-sky-200 underline cursor-pointer">
                                    <span>{baseScarf ? 'Replace' : 'Upload PNG'}</span>
                                    <input
                                      type="file"
                                      accept="image/png,image/webp,image/jpeg,image/svg+xml"
                                      className="hidden"
                                      onChange={(e) => {
                                        handleUploadWinterOuterwear('scarf', e.target.files);
                                        e.target.value = '';
                                      }}
                                    />
                                  </label>
                                  {baseScarf && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveWinterOuterwear('scarf')}
                                      className="text-[11px] text-red-400 hover:text-red-300 underline cursor-pointer"
                                    >
                                      Remove
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Archived Appearance History */}
                    {(activeChar.appearanceHistory?.length || 0) > 0 && (
                      <div className="pt-4 border-t border-slate-800">
                        <button
                          type="button"
                          onClick={() => setShowAppearanceHistory(!showAppearanceHistory)}
                          className="text-xs font-medium text-slate-300 hover:text-amber-300 flex items-center gap-1.5 cursor-pointer tabular-nums"
                        >
                          <History className="w-3.5 h-3.5 text-amber-400" />
                          Archived Appearance History ({activeChar.appearanceHistory!.length})
                        </button>
                        {showAppearanceHistory && (
                          <div className="mt-2.5 space-y-2 max-h-52 overflow-y-auto">
                            {activeChar.appearanceHistory!.map((hist) => {
                              const firstSlug =
                                hist.defaultExpression || Object.keys(hist.expressionsSnapshot)[0];
                              const thumbUrl =
                                firstSlug &&
                                spriteUrls[`${activeChar.id}_hist_${hist.id}_${firstSlug}`];
                              return (
                                <div
                                  key={hist.id}
                                  className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex items-center gap-3 text-xs"
                                >
                                  {thumbUrl && (
                                    <img
                                      src={thumbUrl}
                                      alt={hist.label || 'Archived'}
                                      className="w-10 h-12 object-contain rounded bg-slate-900"
                                    />
                                  )}
                                  <div className="min-w-0">
                                    <p className="font-medium text-slate-200">
                                      {hist.label || (hist.age !== null ? `Age ${hist.age}` : 'Base')}
                                      <span className="ml-2 text-[11px] text-slate-500 font-normal">
                                        ({hist.reason})
                                      </span>
                                    </p>
                                    <p className="text-[11px] text-slate-400 tabular-nums">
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

                  {/* SECTION D: Live Sprite Stage Preview */}
                  <div
                    ref={stagePreviewSectionRef}
                    className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                          <Layers className="w-4 h-4 text-cyan-400" />
                          Live Sprite Stage Preview
                        </h4>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Verifies active Story Play sprite resolution over a scene background.
                        </p>
                      </div>

                      <div className="w-full sm:w-64">
                        <select
                          value={sampleBgId}
                          onChange={(e) => setSampleBgId(e.target.value)}
                          aria-label="Preview Background"
                          className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
                        >
                          {backgrounds.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name} ({b.id})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {(() => {
                      const effectivePreviewOutfitReq =
                        previewOutfitId ||
                        (shouldIgnoreLegacyStaleOutfit(activeChar, activeBook, undefined, books)
                          ? DEFAULT_OUTFIT_SENTINEL
                          : bookState.activeOutfitId);
                      const resolvedPreview = resolveCharacterSpriteForStage(
                        activeChar,
                        previewExpression,
                        effectivePreviewOutfitReq,
                        { book: activeBook, allBooks: books }
                      );
                      const resolvedPreviewOutfitId = resolvedPreview.outfitUsed;
                      const previewUrl =
                        resolvedPreview.status === 'resolved' && resolvedPreview.expressionUsed
                          ? (resolvedPreview.imageBlobId &&
                              blobUrlsById[resolvedPreview.imageBlobId]) ||
                            (resolvedPreview.displayAppearanceAge !== null &&
                              resolvedPreview.displayAppearanceVariantId &&
                              resolvedPreviewOutfitId &&
                              spriteUrls[
                                `${activeChar?.id}_age_${resolvedPreview.displayAppearanceAge}_var_${resolvedPreview.displayAppearanceVariantId}_outfit_${resolvedPreviewOutfitId}_${resolvedPreview.expressionUsed}`
                              ]) ||
                            (resolvedPreview.displayAppearanceAge !== null &&
                              resolvedPreviewOutfitId &&
                              spriteUrls[
                                `${activeChar?.id}_age_${resolvedPreview.displayAppearanceAge}_outfit_${resolvedPreviewOutfitId}_${resolvedPreview.expressionUsed}`
                              ]) ||
                            (resolvedPreview.displayAppearanceAge !== null &&
                              resolvedPreview.displayAppearanceVariantId &&
                              spriteUrls[
                                `${activeChar?.id}_age_${resolvedPreview.displayAppearanceAge}_var_${resolvedPreview.displayAppearanceVariantId}_${resolvedPreview.expressionUsed}`
                              ]) ||
                            (resolvedPreview.displayAppearanceAge !== null &&
                              spriteUrls[
                                `${activeChar?.id}_age_${resolvedPreview.displayAppearanceAge}_${resolvedPreview.expressionUsed}`
                              ]) ||
                            (resolvedPreview.displayAppearanceAge === null
                              ? spriteUrls[`${activeChar?.id}_${resolvedPreview.expressionUsed}`]
                              : null)
                          : null;

                      const quickExprList =
                        resolvedPreview.availableExpressionsForActiveAge.length > 0
                          ? resolvedPreview.availableExpressionsForActiveAge
                          : resolvedPreview.status === 'silhouette'
                          ? []
                          : activeChar
                          ? Object.keys(activeChar.expressions)
                          : [];

                      return (
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                          <div className="md:col-span-8 relative aspect-[16/9] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 shadow-inner flex items-end justify-center">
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

                            {resolvedPreview.status === 'resolved' && previewUrl ? (
                              <img
                                src={previewUrl}
                                alt={resolvedPreview.expressionUsed || previewExpression}
                                className="relative z-10 max-h-[88%] w-auto object-contain transition-all duration-200 drop-shadow-2xl"
                                style={{
                                  transform: `scale(${activeChar.defaultScale || 1.0})`,
                                }}
                              />
                            ) : resolvedPreview.status === 'silhouette' ? (
                              <div className="relative z-10 pb-2">
                                <FallbackSprite
                                  characterId={activeChar.id}
                                  characterName={activeChar.name}
                                  expression={previewExpression}
                                  currentAge={resolvedPreview.targetCurrentAge}
                                  appearanceAge={resolvedPreview.displayAppearanceAge}
                                  subtitle={
                                    resolvedPreview.reason === 'ambiguous_review'
                                      ? 'Shared character needs age confirmation for this book'
                                      : undefined
                                  }
                                  actionLabel={
                                    resolvedPreview.reason === 'ambiguous_review'
                                      ? 'Confirm Age for Book'
                                      : resolvedPreview.targetCurrentAge !== null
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
                                Upload an expression to preview sprite over background
                              </div>
                            )}

                            <div className="absolute bottom-2 left-2 z-20 px-2 py-0.5 rounded bg-black/75 backdrop-blur-md text-[11px] text-amber-300 border border-amber-500/20 font-mono">
                              {activeChar.name}
                              {resolvedPreview.displayAppearanceAge !== null
                                ? ` (Age ${resolvedPreview.displayAppearanceAge})`
                                : ''}
                              {activeBook ? ` · ${activeBook.title}` : ''}
                              : {resolvedPreview.expressionUsed || previewExpression}
                            </div>
                          </div>

                          <div className="md:col-span-4 space-y-3">
                            {resolvedPreview.availableOutfitsForActiveAge.length > 0 && (
                              <div className="space-y-1">
                                <label className="block text-xs font-medium text-slate-300">
                                  Preview Outfit
                                </label>
                                <select
                                  value={previewOutfitId}
                                  onChange={(e) => setPreviewOutfitId(e.target.value)}
                                  aria-label="Preview Outfit"
                                  className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
                                >
                                  <option value="">
                                    Auto ({activeBook ? 'Book State / Default' : 'Default'})
                                  </option>
                                  <option value={DEFAULT_OUTFIT_SENTINEL}>
                                    Designated Default Outfit
                                  </option>
                                  {resolvedPreview.availableOutfitsForActiveAge.map((o) => (
                                    <option key={o.id} value={o.id}>
                                      {o.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                            <div className="space-y-2">
                              <span className="block text-xs font-medium text-slate-300">
                                Test Active Age Expressions
                              </span>
                              {quickExprList.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {quickExprList.map((slug) => (
                                    <button
                                      key={slug}
                                      type="button"
                                      onClick={() => setPreviewExpression(slug)}
                                      className={`px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer border ${
                                        previewExpression === slug
                                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold'
                                          : 'bg-slate-950 hover:bg-slate-800 text-slate-300 border-slate-800'
                                      }`}
                                    >
                                      {slug}
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-[11px] text-slate-500">
                                  No resolved expressions for the active book&apos;s age yet.
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </>
              );
            })()
          ) : (
            <div className="p-12 text-center bg-slate-900/60 rounded-xl border border-slate-800 space-y-3">
              <User className="w-8 h-8 text-slate-600 mx-auto" />
              <div>
                <p className="text-sm font-medium text-slate-300">No character selected</p>
                <p className="text-xs text-slate-500 mt-1">
                  Select a character from the Character Library or register a new character.
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateCharacterModal}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Character
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Register / Edit Character Modal */}
      {isCharModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <User className="w-5 h-5 text-amber-400" />
                {charModalMode === 'create'
                  ? 'Register New Character'
                  : `Edit Profile: ${newCharName}`}
              </h3>
              <button
                type="button"
                onClick={() => setIsCharModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1 cursor-pointer"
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
                    placeholder="e.g. elena, marcus_hale"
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
                    placeholder="e.g. Elena Vance"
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
                  placeholder="e.g. Elena, Vance, Captain Vance"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Role / Category Hint (Optional)
                  </label>
                  <input
                    type="text"
                    value={newCharRole}
                    onChange={(e) => setNewCharRole(e.target.value)}
                    placeholder="e.g. Student, Professor, Mother"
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
                  Tags (Comma-separated, optional)
                </label>
                <input
                  type="text"
                  value={newCharTags}
                  onChange={(e) => setNewCharTags(e.target.value)}
                  placeholder="e.g. scholar, guild, rival"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Physical Appearance
                </label>
                <input
                  type="text"
                  value={newCharAppearance}
                  onChange={(e) => setNewCharAppearance(e.target.value)}
                  placeholder="e.g. Dark coat, silver compass pendant, sharp grey eyes"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Description &amp; Distinguishing Notes
                </label>
                <textarea
                  rows={2}
                  value={newCharDescription}
                  onChange={(e) => setNewCharDescription(e.target.value)}
                  placeholder="e.g. Guarded navigator with dry wit and a hidden loyalty"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 resize-none"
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

              {isModalCharPlayer && (
                <div
                  data-testid="modal-player-visibility-section"
                  className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      {editDisplayPlayerSprite ? (
                        <Eye className="w-3.5 h-3.5 text-amber-400" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                      )}
                      Visibility
                    </span>
                    {activeBook && (
                      <span className="text-[10px] text-slate-400 truncate max-w-[180px]">
                        {activeBook.title}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <label
                        htmlFor="modal-display-player-sprite-toggle"
                        className="block text-xs font-medium text-slate-300 cursor-pointer"
                      >
                        Display player sprite
                      </label>
                      <p className="text-[10px] text-slate-400">
                        Purely visual — hides the player sprite in Normal Play &amp; Focus Mode while keeping identity, voice, memory, and interactions intact.
                      </p>
                    </div>
                    <button
                      id="modal-display-player-sprite-toggle"
                      type="button"
                      role="switch"
                      aria-checked={editDisplayPlayerSprite}
                      aria-label="Display player sprite"
                      disabled={!activeBook}
                      onClick={() => setEditDisplayPlayerSprite((prev) => !prev)}
                      className={`relative inline-flex h-5 w-10 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        editDisplayPlayerSprite
                          ? 'bg-amber-500 border-amber-400'
                          : 'bg-slate-800 border-slate-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                          editDisplayPlayerSprite ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}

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
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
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
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                  <Upload className="w-5 h-5 text-amber-400" />
                  Upload Sprite Expression
                </h3>
                {targetExprAge !== null && (
                  <p className="text-[11px] text-amber-300 mt-0.5">
                    Scoped strictly to Age {targetExprAge}
                    {targetExprVariantId ? ` · Variant: ${targetExprVariantId}` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setIsExprModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 text-lg leading-none p-1 cursor-pointer"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveExpression} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Target Character
                </label>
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
                        style={CHECKERBOARD_STYLE}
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
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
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

      {/* Rename Expression Label Modal */}
      {renameExprState && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h3 className="text-sm font-semibold text-slate-100">
                Edit Expression Label
              </h3>
              <button
                type="button"
                onClick={() => setRenameExprState(null)}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveRenameLabel} className="space-y-3">
              <div>
                <p className="text-[11px] text-slate-400 mb-2">
                  Slug <code className="text-amber-300 font-mono">{renameExprState.slug}</code> stays unchanged so existing scenes keep working.
                </p>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Display Label
                </label>
                <input
                  type="text"
                  required
                  value={renameLabelInput}
                  onChange={(e) => setRenameLabelInput(e.target.value)}
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setRenameExprState(null)}
                  className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg cursor-pointer"
                >
                  Save Label
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Sprite Lightbox Preview Modal */}
      {lightboxPreview && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxPreview(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-2.5">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  {lightboxPreview.title}
                </h3>
                {lightboxPreview.subtitle && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {lightboxPreview.subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLightboxPreview(null)}
                className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              className="w-full h-[420px] rounded-xl border border-slate-800 flex items-end justify-center overflow-hidden p-4"
              style={CHECKERBOARD_STYLE}
            >
              <img
                src={lightboxPreview.url}
                alt={lightboxPreview.title}
                className="max-h-full max-w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Cross-Reference Impact Confirmation Dialog */}
      {pendingConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-100">
                  {pendingConfirm.type === 'delete_character'
                    ? `Delete "${pendingConfirm.char.name}"?`
                    : pendingConfirm.type === 'delete_expression'
                    ? `Delete "${pendingConfirm.slug}" expression?`
                    : `Replace "${pendingConfirm.slug}" sprite?`}
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {pendingConfirm.type === 'delete_character'
                    ? `This permanently removes "${pendingConfirm.char.name}" (${pendingConfirm.char.id}) and its stored expressions.`
                    : pendingConfirm.type === 'delete_expression'
                    ? `This removes "${pendingConfirm.slug}" from ${pendingConfirm.scopeLabel}.`
                    : `Replacing "${pendingConfirm.slug}" in ${pendingConfirm.scopeLabel} updates this appearance's image file.`}
                </p>
              </div>
            </div>

            {pendingConfirm.audit.warningDetails.length > 0 && (
              <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5 text-xs text-amber-200/90">
                <p className="font-semibold text-amber-300">Active References Detected:</p>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-300">
                  {pendingConfirm.audit.warningDetails.map((detail, idx) => (
                    <li key={idx}>{detail}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPendingAction}
                className={`px-4 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                  pendingConfirm.type === 'replace_expression'
                    ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                    : 'bg-red-600 hover:bg-red-500 text-white'
                }`}
              >
                {pendingConfirm.type === 'replace_expression'
                  ? 'Choose Replacement Image'
                  : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Character Appearance Initialization / Update Modal */}
      {appearanceModalState && (
        <CharacterAppearanceModal
          character={appearanceModalState.char}
          activeBook={activeBook}
          allBooks={books}
          initialTargetAge={appearanceModalState.targetAge}
          initialVariantId={appearanceModalState.variantId}
          initialOutfitMode={appearanceModalState.outfitMode}
          initialOutfitId={appearanceModalState.outfitId}
          initialOutfitName={appearanceModalState.outfitName}
          initialOutfitCategory={appearanceModalState.outfitCategory}
          initialOutfitContextTags={appearanceModalState.outfitContextTags}
          initialOutfitSeasons={appearanceModalState.outfitSeasons}
          onBookUpdated={onBookUpdated}
          onSaved={async (updatedChar, updatedBook) => {
            if (updatedBook) {
              await onBookUpdated?.(updatedBook);
            }
            await onRefresh();
            const resolvedAge = updatedBook
              ? getBookCharacterAgeState(updatedBook, updatedChar, books).currentAppearanceAge
              : updatedChar.currentAppearanceAge;
            if (typeof resolvedAge === 'number') {
              setSelectedViewAge(resolvedAge);
            }
            setAppearanceModalState(null);
            setStatusMessage(
              `Saved Age ${resolvedAge ?? ''} appearance for ${updatedChar.name}${
                activeBook ? ` (${activeBook.title})` : ''
              }.`
            );
          }}
          onClose={() => setAppearanceModalState(null)}
        />
      )}
    </div>
  );
};
