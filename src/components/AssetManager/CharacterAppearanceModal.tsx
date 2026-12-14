import React, { useEffect, useRef, useState } from 'react';
import {
  BookRecord,
  CharacterAsset,
  CharacterExpression,
  OutfitCategory,
  StorySeason,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  findPreviousAppearanceEntry,
  getAppearanceVariantsForAge,
  getBookCharacterAgeState,
  parseNumericAge,
  resolveCharacterSpriteForStage,
  saveCharacterAgeAppearance,
} from '../../services/characterAgeService';
import {
  inferOutfitCategoryAndTags,
  OUTFIT_CATEGORIES,
  OUTFIT_CATEGORY_LABELS,
} from '../../services/characterOutfitService';
import { SEASON_LABELS, STORY_SEASONS } from '../../services/seasonalOutfitService';
import { Upload, Check, Sparkles, Image as ImageIcon, Shirt, Clock } from 'lucide-react';

interface CharacterAppearanceModalProps {
  character: CharacterAsset;
  activeBook?: BookRecord | null;
  allBooks?: BookRecord[];
  initialTargetAge?: number;
  initialVariantId?: string;
  initialOutfitMode?: boolean;
  initialOutfitId?: string;
  initialOutfitName?: string;
  initialOutfitCategory?: OutfitCategory;
  initialOutfitContextTags?: string[];
  initialOutfitSeasons?: StorySeason[];
  onBookUpdated?: (updatedBook: BookRecord) => Promise<void> | void;
  onSaved: (updatedChar: CharacterAsset, updatedBook?: BookRecord | null) => Promise<void> | void;
  onClose: () => void;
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

export const CharacterAppearanceModal: React.FC<CharacterAppearanceModalProps> = ({
  character,
  activeBook,
  allBooks,
  initialTargetAge,
  initialVariantId,
  initialOutfitMode = false,
  initialOutfitId,
  initialOutfitName,
  initialOutfitCategory,
  initialOutfitContextTags,
  initialOutfitSeasons,
  onBookUpdated,
  onSaved,
  onClose,
}) => {
  const bookAgeState = getBookCharacterAgeState(activeBook, character, allBooks);
  const numericCurrentAge =
    bookAgeState.currentAge !== undefined
      ? bookAgeState.currentAge
      : parseNumericAge(character.age);

  const defaultTargetAge =
    initialTargetAge ??
    bookAgeState.pendingAppearanceAge ??
    numericCurrentAge ??
    12;

  const [targetAge, setTargetAge] = useState<number>(defaultTargetAge);
  const initialVariants = getAppearanceVariantsForAge(
    character.ageAppearances?.[String(defaultTargetAge)]
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    initialVariantId ||
      (defaultTargetAge === bookAgeState.currentAge ? bookAgeState.activeAppearanceId : undefined) ||
      character.ageAppearances?.[String(defaultTargetAge)]?.defaultVariantId ||
      initialVariants[0]?.id ||
      'default'
  );
  const [newVariantName, setNewVariantName] = useState<string>('');
  const [setAsDefaultForAge, setSetAsDefaultForAge] = useState<boolean>(
    initialVariants.length === 0 ||
      character.ageAppearances?.[String(defaultTargetAge)]?.defaultVariantId === selectedVariantId
  );
  const [ageLabel, setAgeLabel] = useState<string>(
    character.ageAppearances?.[String(defaultTargetAge)]?.label || `Age ${defaultTargetAge}`
  );
  const [appearanceDescription, setAppearanceDescription] = useState<string>(
    character.ageAppearances?.[String(defaultTargetAge)]?.appearanceDescription ||
      character.appearance ||
      ''
  );
  const [expressionSlug, setExpressionSlug] = useState<string>('neutral');
  const [expressionLabel, setExpressionLabel] = useState<string>('Neutral');
  const [makeActive, setMakeActive] = useState<boolean>(
    bookAgeState.ageStatus === 'ambiguous_review' ||
      numericCurrentAge === undefined ||
      numericCurrentAge === defaultTargetAge ||
      bookAgeState.pendingAppearanceAge === defaultTargetAge
  );

  // Optional outfit toggle + contextual metadata (NEVER auto-replaces default or auto-equips globally)
  const [uploadAsOutfit, setUploadAsOutfit] = useState<boolean>(initialOutfitMode);
  const [outfitName, setOutfitName] = useState<string>(initialOutfitName || '');
  const [outfitDescription, setOutfitDescription] = useState<string>('');
  const [outfitCategory, setOutfitCategory] = useState<OutfitCategory>(
    initialOutfitCategory || 'custom'
  );
  const [hasEditedCategory, setHasEditedCategory] = useState<boolean>(Boolean(initialOutfitCategory));
  const [outfitContextTagsText, setOutfitContextTagsText] = useState<string>(
    initialOutfitContextTags ? initialOutfitContextTags.join(', ') : ''
  );
  const [hasEditedTags, setHasEditedTags] = useState<boolean>(Boolean(initialOutfitContextTags?.length));
  const [outfitSeasons, setOutfitSeasons] = useState<StorySeason[]>(initialOutfitSeasons || []);
  const [setOutfitAsDefault, setSetOutfitAsDefault] = useState<boolean>(false);
  const [equipOutfitInBook, setEquipOutfitInBook] = useState<boolean>(false);

  // Upload or reuse existing image
  const [uploadMode, setUploadMode] = useState<'upload' | 'existing'>('upload');
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [selectedExistingExpr, setSelectedExistingExpr] = useState<{
    sourceLabel: string;
    expr: CharacterExpression;
  } | null>(null);

  const [previousPreviewUrl, setPreviousPreviewUrl] = useState<string | null>(null);
  const [existingImageOptions, setExistingImageOptions] = useState<
    { key: string; sourceLabel: string; expr: CharacterExpression; url: string }[]
  >([]);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previousAppearanceEntry = findPreviousAppearanceEntry(
    character,
    numericCurrentAge,
    bookAgeState.currentAppearanceAge
  );
  const previousAppearanceAge =
    bookAgeState.currentAppearanceAge ?? previousAppearanceEntry?.age ?? null;

  // Load existing appearance preview + reusable images from base expressions, other ages, & history
  useEffect(() => {
    let mounted = true;
    const loadExisting = async () => {
      const resolvedPrev = resolveCharacterSpriteForStage(character, 'neutral', undefined, {
        book: activeBook,
        allBooks,
      });
      let prevBlobId = resolvedPrev.imageBlobId;
      if (!prevBlobId && previousAppearanceEntry) {
        prevBlobId =
          previousAppearanceEntry.expressions[previousAppearanceEntry.defaultExpression]
            ?.blobId || Object.values(previousAppearanceEntry.expressions)[0]?.blobId || null;
      }
      if (!prevBlobId) {
        prevBlobId = Object.values(character.expressions || {})[0]?.blobId || null;
      }

      if (prevBlobId) {
        const url = await assetRepository.getBlobUrl(prevBlobId);
        if (mounted) setPreviousPreviewUrl(url);
      }

      const seenBlobIds = new Set<string>();
      const collected: {
        key: string;
        sourceLabel: string;
        expr: CharacterExpression;
        url: string;
      }[] = [];

      const collectExprMap = async (
        map: Record<string, CharacterExpression> | undefined,
        labelPrefix: string
      ) => {
        if (!map) return;
        for (const [slug, expr] of Object.entries(map)) {
          if (!expr?.blobId || seenBlobIds.has(expr.blobId)) continue;
          seenBlobIds.add(expr.blobId);
          const url = await assetRepository.getBlobUrl(expr.blobId);
          if (url) {
            collected.push({
              key: `${labelPrefix}_${slug}_${expr.blobId}`,
              sourceLabel: `${labelPrefix} · ${slug}`,
              expr,
              url,
            });
          }
        }
      };

      await collectExprMap(character.expressions, 'Base');
      for (const [ageKey, entry] of Object.entries(character.ageAppearances || {})) {
        await collectExprMap(entry.expressions, `Age ${ageKey}`);
        for (const variant of getAppearanceVariantsForAge(entry)) {
          await collectExprMap(variant.expressions, `Age ${ageKey} (${variant.name})`);
        }
      }
      for (const hist of character.appearanceHistory || []) {
        await collectExprMap(
          hist.expressionsSnapshot,
          hist.age !== null ? `Archived Age ${hist.age}` : 'Archived Base'
        );
      }

      if (mounted) setExistingImageOptions(collected);
    };

    loadExisting();
    return () => {
      mounted = false;
    };
  }, [character, previousAppearanceEntry, activeBook, allBooks]);

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    };
  }, [pendingPreviewUrl]);

  const handleFileChange = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const valid = ['image/png', 'image/webp', 'image/jpeg', 'image/svg+xml'];
    if (!valid.includes(file.type)) {
      setErrorMessage('Please upload a PNG, WebP, JPG, or SVG sprite image.');
      return;
    }
    setErrorMessage(null);
    setPendingBlob(file);
    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    setPendingPreviewUrl(URL.createObjectURL(file));

    const nameNoExt = file.name.replace(/\.[^.]+$/, '').toLowerCase();
    for (const tag of COMMON_EXPRESSIONS) {
      if (nameNoExt.includes(tag)) {
        setExpressionSlug(tag);
        setExpressionLabel(tag.charAt(0).toUpperCase() + tag.slice(1));
        break;
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(targetAge) || targetAge < 0) {
      setErrorMessage('Please enter a valid numeric age (0 or higher).');
      return;
    }
    if (uploadMode === 'upload' && !pendingBlob) {
      setErrorMessage('Please select or drop a sprite image to upload.');
      return;
    }
    if (uploadMode === 'existing' && !selectedExistingExpr) {
      setErrorMessage('Please select an existing sprite image or upload a new file.');
      return;
    }
    if (uploadAsOutfit && !outfitName.trim()) {
      setErrorMessage('Please enter an outfit name (e.g. Winter Coat).');
      return;
    }

    if (selectedVariantId === '__new__' && !newVariantName.trim()) {
      setErrorMessage('Please enter a name for the new appearance variant (e.g. Formal Robes).');
      return;
    }

    const cleanExprSlug =
      expressionSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'neutral';

    const targetAgeEntry = character.ageAppearances?.[String(targetAge)];
    const resolvedVariantId =
      selectedVariantId === '__new__'
        ? newVariantName
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '_') || `variant_${Date.now()}`
        : selectedVariantId || targetAgeEntry?.defaultVariantId || 'default';
    const resolvedVariantName =
      selectedVariantId === '__new__'
        ? newVariantName.trim()
        : targetAgeEntry?.variants?.[resolvedVariantId]?.name ||
          (resolvedVariantId === 'default' ? `Default (Age ${targetAge})` : resolvedVariantId);

    setIsSaving(true);
    setErrorMessage(null);
    const parsedTags = outfitContextTagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const cleanOutfitId =
      initialOutfitId ||
      outfitName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '_');

    try {
      let updated: CharacterAsset;
      if (uploadMode === 'upload' && pendingBlob) {
        if (uploadAsOutfit) {
          updated = await saveCharacterAgeAppearance(character.id, {
            age: targetAge,
            label: ageLabel.trim() || `Age ${targetAge}`,
            appearanceDescription: appearanceDescription.trim() || undefined,
            variantId: resolvedVariantId,
            variantName: resolvedVariantName,
            setAsDefaultForAge,
            bookId: activeBook?.id,
            newOutfitUploads: [
              {
                outfitId: cleanOutfitId,
                outfitName: outfitName.trim(),
                outfitDescription: outfitDescription.trim() || undefined,
                outfitCategory,
                outfitContextTags: parsedTags,
                outfitSeasons: outfitSeasons.length > 0 ? outfitSeasons : undefined,
                setAsDefault: setOutfitAsDefault,
                expressionSlug: cleanExprSlug,
                expressionLabel: expressionLabel.trim() || cleanExprSlug,
                blob: pendingBlob,
              },
            ],
            setOutfitAsDefault,
            makeOutfitActive: equipOutfitInBook,
            ...(equipOutfitInBook ? { activeOutfitId: cleanOutfitId } : {}),
            makeActive,
          });
        } else {
          updated = await saveCharacterAgeAppearance(character.id, {
            age: targetAge,
            label: ageLabel.trim() || `Age ${targetAge}`,
            appearanceDescription: appearanceDescription.trim() || undefined,
            variantId: resolvedVariantId,
            variantName: resolvedVariantName,
            setAsDefaultForAge,
            bookId: activeBook?.id,
            defaultExpression:
              targetAgeEntry?.variants?.[resolvedVariantId]?.defaultExpression ||
              targetAgeEntry?.defaultExpression ||
              cleanExprSlug,
            newSpriteUploads: [
              {
                slug: cleanExprSlug,
                label: expressionLabel.trim() || cleanExprSlug,
                blob: pendingBlob,
              },
            ],
            makeActive,
          });
        }
      } else if (selectedExistingExpr) {
        const reusedExpr: CharacterExpression = {
          ...selectedExistingExpr.expr,
          expression: cleanExprSlug,
          label: expressionLabel.trim() || cleanExprSlug,
          updatedAt: Date.now(),
        };
        if (uploadAsOutfit) {
          updated = await saveCharacterAgeAppearance(character.id, {
            age: targetAge,
            label: ageLabel.trim() || `Age ${targetAge}`,
            appearanceDescription: appearanceDescription.trim() || undefined,
            variantId: resolvedVariantId,
            variantName: resolvedVariantName,
            setAsDefaultForAge,
            bookId: activeBook?.id,
            reusedOutfitUploads: [
              {
                outfitId: cleanOutfitId,
                outfitName: outfitName.trim(),
                outfitDescription: outfitDescription.trim() || undefined,
                outfitCategory,
                outfitContextTags: parsedTags,
                outfitSeasons: outfitSeasons.length > 0 ? outfitSeasons : undefined,
                setAsDefault: setOutfitAsDefault,
                expressionSlug: cleanExprSlug,
                expressionLabel: expressionLabel.trim() || cleanExprSlug,
                expr: reusedExpr,
              },
            ],
            setOutfitAsDefault,
            makeOutfitActive: equipOutfitInBook,
            ...(equipOutfitInBook ? { activeOutfitId: cleanOutfitId } : {}),
            makeActive,
          });
        } else {
          updated = await saveCharacterAgeAppearance(character.id, {
            age: targetAge,
            label: ageLabel.trim() || `Age ${targetAge}`,
            appearanceDescription: appearanceDescription.trim() || undefined,
            variantId: resolvedVariantId,
            variantName: resolvedVariantName,
            setAsDefaultForAge,
            bookId: activeBook?.id,
            defaultExpression:
              targetAgeEntry?.variants?.[resolvedVariantId]?.defaultExpression ||
              targetAgeEntry?.defaultExpression ||
              cleanExprSlug,
            reusedExpressions: {
              [cleanExprSlug]: reusedExpr,
            },
            makeActive,
          });
        }
      } else {
        throw new Error('No sprite selected.');
      }

      const refreshedBook = activeBook ? await assetRepository.getBook(activeBook.id) : null;
      if (refreshedBook && onBookUpdated) {
        await onBookUpdated(refreshedBook);
      }
      await onSaved(updated, refreshedBook);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to save age appearance.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-8">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-400" />
              Initialize / Update Age Appearance
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Character: <strong className="text-amber-300">{character.name}</strong>
              {activeBook ? (
                <>
                  {' · '}Book: <strong className="text-slate-200">{activeBook.title}</strong>
                </>
              ) : null}
              {' · '}Age in Book:{' '}
              <span className="text-indigo-300 font-semibold">
                {bookAgeState.ageStatus === 'ambiguous_review'
                  ? 'Needs Confirmation'
                  : numericCurrentAge !== undefined
                  ? numericCurrentAge
                  : 'Unspecified'}
              </span>{' '}
              · Previous Appearance Age:{' '}
              <span className="text-slate-300 font-semibold">
                {previousAppearanceAge !== null ? previousAppearanceAge : 'None'}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 text-xl leading-none p-1 cursor-pointer"
          >
            &times;
          </button>
        </div>

        {errorMessage && (
          <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-800 text-red-200 text-xs">
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4 text-xs">
          {/* Existing vs New Appearance Age Side-by-Side Header */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center p-3 rounded-xl bg-slate-950 border border-slate-800">
            <div className="sm:col-span-4 flex flex-col items-center">
              <span className="text-[10px] uppercase tracking-wider text-slate-400 mb-1.5">
                Existing Appearance {previousAppearanceAge !== null ? `(Age ${previousAppearanceAge})` : ''}
              </span>
              <div className="w-28 h-32 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center overflow-hidden">
                {previousPreviewUrl ? (
                  <img
                    src={previousPreviewUrl}
                    alt="Previous appearance"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[10px] text-slate-500 text-center px-2">
                    No prior sprite
                  </span>
                )}
              </div>
            </div>

            <div className="sm:col-span-8 space-y-2.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    New Appearance Age
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    required
                    value={targetAge}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      const nextAge = Number.isFinite(val) ? val : 0;
                      setTargetAge(nextAge);
                      setAgeLabel(`Age ${nextAge}`);
                      const nextEntry = character.ageAppearances?.[String(nextAge)];
                      const nextVars = getAppearanceVariantsForAge(nextEntry);
                      setSelectedVariantId(
                        nextEntry?.defaultVariantId || nextVars[0]?.id || 'default'
                      );
                    }}
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-amber-300 font-bold font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Stage / Timeline Label
                  </label>
                  <input
                    type="text"
                    value={ageLabel}
                    onChange={(e) => setAgeLabel(e.target.value)}
                    placeholder="e.g. Year 2, Teen, Adult"
                    className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                  />
                </div>
              </div>

              {/* Appearance Variant Selector for targetAge */}
              {(() => {
                const ageVariants = getAppearanceVariantsForAge(
                  character.ageAppearances?.[String(targetAge)]
                );
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-300 mb-1">
                        Appearance Variant (Age {targetAge})
                      </label>
                      <select
                        value={selectedVariantId}
                        onChange={(e) => setSelectedVariantId(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                      >
                        {ageVariants.length === 0 ? (
                          <option value="default">Default (Age {targetAge})</option>
                        ) : (
                          ageVariants.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                              {v.id === character.ageAppearances?.[String(targetAge)]?.defaultVariantId
                                ? ' (Default)'
                                : ''}
                            </option>
                          ))
                        )}
                        <option value="__new__">+ Create New Variant for Age {targetAge}...</option>
                      </select>
                    </div>
                    {selectedVariantId === '__new__' ? (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-300 mb-1">
                          New Variant Name
                        </label>
                        <input
                          type="text"
                          value={newVariantName}
                          onChange={(e) => setNewVariantName(e.target.value)}
                          placeholder="e.g. Formal Robes, Casual"
                          className="w-full px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                        />
                      </div>
                    ) : (
                      <div className="flex items-end pb-1">
                        <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={setAsDefaultForAge}
                            onChange={(e) => setSetAsDefaultForAge(e.target.checked)}
                            className="accent-indigo-500 rounded"
                          />
                          <span>Default for Age {targetAge}</span>
                        </label>
                      </div>
                    )}
                  </div>
                );
              })()}

              {selectedVariantId === '__new__' && (
                <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={setAsDefaultForAge}
                    onChange={(e) => setSetAsDefaultForAge(e.target.checked)}
                    className="accent-indigo-500 rounded"
                  />
                  <span>Mark new variant as default appearance for Age {targetAge}</span>
                </label>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Appearance Description (for this age)
                </label>
                <input
                  type="text"
                  value={appearanceDescription}
                  onChange={(e) => setAppearanceDescription(e.target.value)}
                  placeholder="e.g. Taller frame, sharper jawline, tailored academy coat"
                  className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>

              <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={makeActive}
                  onChange={(e) => setMakeActive(e.target.checked)}
                  className="accent-amber-500 rounded"
                />
                <span>
                  {activeBook
                    ? `Set Age ${targetAge} as active appearance in "${activeBook.title}" immediately (other books keep their own ages)`
                    : `Set Age ${targetAge} as active displayed appearance immediately (previous ages remain archived)`}
                </span>
              </label>
            </div>
          </div>

          {/* Expression Tag + Optional Outfit Mode */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-300 mb-1">
                Expression Tag
              </label>
              <div className="flex flex-wrap gap-1 mb-1.5">
                {COMMON_EXPRESSIONS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      setExpressionSlug(tag);
                      setExpressionLabel(tag.charAt(0).toUpperCase() + tag.slice(1));
                    }}
                    className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                      expressionSlug === tag
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={expressionSlug}
                  onChange={(e) => setExpressionSlug(e.target.value)}
                  placeholder="slug e.g. neutral"
                  className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100 font-mono"
                />
                <input
                  type="text"
                  value={expressionLabel}
                  onChange={(e) => setExpressionLabel(e.target.value)}
                  placeholder="Label e.g. Neutral"
                  className="px-2.5 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
              <label className="flex items-center gap-2 text-xs font-medium text-indigo-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={uploadAsOutfit}
                  onChange={(e) => setUploadAsOutfit(e.target.checked)}
                  className="accent-indigo-500 rounded"
                />
                <Shirt className="w-3.5 h-3.5" />
                <span>Assign to a Contextual Outfit (Optional)</span>
              </label>
              {uploadAsOutfit ? (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={outfitName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOutfitName(val);
                      if (!hasEditedCategory || !hasEditedTags) {
                        const inferred = inferOutfitCategoryAndTags({ name: val });
                        if (!hasEditedCategory) setOutfitCategory(inferred.category);
                        if (!hasEditedTags) setOutfitContextTagsText(inferred.contextTags.join(', '));
                      }
                    }}
                    placeholder="Outfit name e.g. Field Uniform, Winter Cloak"
                    className="w-full px-2.5 py-1 bg-slate-800 border border-slate-700 rounded text-xs text-slate-100"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <select
                      value={outfitCategory}
                      aria-label="Outfit Category"
                      onChange={(e) => {
                        const nextCat = e.target.value as OutfitCategory;
                        setOutfitCategory(nextCat);
                        setHasEditedCategory(true);
                        if (!hasEditedTags) {
                          const inferred = inferOutfitCategoryAndTags({ category: nextCat });
                          setOutfitContextTagsText(inferred.contextTags.join(', '));
                        }
                      }}
                      className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-[11px] text-slate-100"
                    >
                      {OUTFIT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {OUTFIT_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={outfitContextTagsText}
                      onChange={(e) => {
                        setOutfitContextTagsText(e.target.value);
                        setHasEditedTags(true);
                      }}
                      placeholder="Tags: training, tournament, outdoor"
                      aria-label="Outfit Context Tags"
                      className="w-full px-2 py-1 bg-slate-800 border border-slate-700 rounded text-[11px] text-slate-100"
                    />
                  </div>
                  <input
                    type="text"
                    value={outfitDescription}
                    onChange={(e) => setOutfitDescription(e.target.value)}
                    placeholder="Optional outfit notes"
                    className="w-full px-2.5 py-1 bg-slate-800 border border-slate-700 rounded text-xs text-slate-100"
                  />
                  <div className="space-y-1">
                    <span className="block text-[11px] text-slate-400">
                      Seasons (Optional — leave unchecked for year-round / non-seasonal)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {STORY_SEASONS.map((season) => {
                        const active = outfitSeasons.includes(season);
                        return (
                          <button
                            key={season}
                            type="button"
                            onClick={() =>
                              setOutfitSeasons((prev) =>
                                prev.includes(season)
                                  ? prev.filter((s) => s !== season)
                                  : [...prev, season]
                              )
                            }
                            className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer transition-colors ${
                              active
                                ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-medium'
                                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {SEASON_LABELS[season]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1 pt-0.5 text-[11px] text-slate-400">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={setOutfitAsDefault}
                        onChange={(e) => setSetOutfitAsDefault(e.target.checked)}
                        className="accent-indigo-500 rounded"
                      />
                      <span>Set as Default Outfit (off = keep existing default)</span>
                    </label>
                    {activeBook && (
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={equipOutfitInBook}
                          onChange={(e) => setEquipOutfitInBook(e.target.checked)}
                          className="accent-amber-500 rounded"
                        />
                        <span>Wear right now in &ldquo;{activeBook.title}&rdquo;</span>
                      </label>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 leading-snug">
                  Saved directly to Age {targetAge}&apos;s default expression set. Previous age expressions stay preserved cleanly in history.
                </p>
              )}
            </div>
          </div>

          {/* Upload New vs Select Existing Image */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setUploadMode('upload')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
                  uploadMode === 'upload'
                    ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Upload New Sprite
              </button>
              <button
                type="button"
                onClick={() => setUploadMode('existing')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
                  uploadMode === 'existing'
                    ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Select Existing Image ({existingImageOptions.length})
              </button>
            </div>

            {uploadMode === 'upload' ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-700 hover:border-amber-500/60 rounded-xl p-5 text-center cursor-pointer bg-slate-950/60 transition-colors"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/webp,image/jpeg,image/svg+xml"
                  onChange={(e) => handleFileChange(e.target.files)}
                  className="hidden"
                />
                {pendingPreviewUrl ? (
                  <div className="flex flex-col items-center gap-2">
                    <img
                      src={pendingPreviewUrl}
                      alt="New sprite preview"
                      className="max-h-40 w-auto object-contain rounded-lg"
                    />
                    <span className="text-[11px] text-emerald-400 font-medium">
                      Ready to save for Age {targetAge} ({expressionSlug}) — click to change image
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <Upload className="w-6 h-6 text-amber-400 mx-auto" />
                    <p className="text-xs text-slate-300 font-medium">
                      Click to choose Age {targetAge} sprite image
                    </p>
                    <p className="text-[11px] text-slate-500">PNG, WebP, JPG, or SVG</p>
                  </div>
                )}
              </div>
            ) : existingImageOptions.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-center text-slate-400 text-xs">
                No existing sprite images available for this character yet. Upload a new sprite above.
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 max-h-48 overflow-y-auto p-2 rounded-xl bg-slate-950 border border-slate-800">
                {existingImageOptions.map((opt) => {
                  const isSel = selectedExistingExpr?.expr.blobId === opt.expr.blobId;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() =>
                        setSelectedExistingExpr({
                          sourceLabel: opt.sourceLabel,
                          expr: opt.expr,
                        })
                      }
                      className={`p-1.5 rounded-lg border text-center cursor-pointer transition-all ${
                        isSel
                          ? 'border-amber-400 bg-amber-500/15 ring-1 ring-amber-400'
                          : 'border-slate-800 bg-slate-900 hover:border-slate-700'
                      }`}
                    >
                      <img
                        src={opt.url}
                        alt={opt.sourceLabel}
                        className="h-20 w-full object-contain mx-auto"
                      />
                      <span className="block text-[10px] text-slate-300 truncate mt-1">
                        {opt.sourceLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              All prior age sprites remain safely archived.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {isSaving ? 'Saving...' : `Save Age ${targetAge} Appearance`}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
