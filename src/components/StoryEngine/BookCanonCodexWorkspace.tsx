import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Database,
  Edit3,
  Eye,
  GitBranch,
  Globe,
  Link2,
  List,
  Plus,
  Search,
  Shield,
  Sparkles,
  Tag,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  BookCanonCodex,
  BookCanonConfig,
  BookRecord,
  CanonCollection,
  CharacterAsset,
  CodexCharacterNarrativeRole,
  CodexCharacterRecord,
  CodexGeneralFactRecord,
  CodexGeneralFactScope,
  CodexRelationshipRecord,
  CodexTimelineEventRecord,
  CodexWorldLoreCategory,
  CodexWorldLoreRecord,
  ImportedStoryRecord,
  StoryMemoryState,
} from '../../types/vn';
import {
  CODEX_GENERAL_FACT_SCOPES,
  CODEX_NARRATIVE_ROLES,
  CODEX_WORLD_LORE_CATEGORIES,
  COMMON_RELATIONSHIP_TYPE_SUGGESTIONS,
  CharacterDeletionImpact,
  deleteCodexCharacter,
  deleteCodexGeneralFact,
  deleteCodexRelationship,
  deleteCodexTimelineEvent,
  deleteCodexWorldLore,
  ensureBookCanonCodex,
  filterCodexCharacters,
  filterCodexRelationships,
  getCharacterDeletionImpact,
  getCodexFacets,
  getDynamicOverlayForCodexCharacter,
  getRelationshipsForCharacter,
  migrateExistingDataIntoCodex,
  upsertCodexCharacter,
  upsertCodexGeneralFact,
  upsertCodexRelationship,
  upsertCodexTimelineEvent,
  upsertCodexWorldLore,
} from '../../services/bookCanonCodexService';
import { CodexRelationshipGraph } from './CodexRelationshipGraph';

export type CodexSectionTab =
  | 'characters'
  | 'relationships'
  | 'world_lore'
  | 'timeline'
  | 'general_facts';

interface BookCanonCodexWorkspaceProps {
  activeSection: CodexSectionTab;
  onChangeSection: (section: CodexSectionTab) => void;
  bookConfig: BookCanonConfig;
  activeBook?: BookRecord | null;
  activeStory?: ImportedStoryRecord | null;
  selectedCollection: CanonCollection | null;
  characters?: CharacterAsset[];
  onUpdateBookCanonConfig: (nextConfig: BookCanonConfig) => Promise<void> | void;
  onUpdateStoryMemory?: (nextMemory: StoryMemoryState) => Promise<void> | void;
}

function splitCommaOrLineList(raw: string): string[] {
  return (raw || '')
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitLineList(raw: string): string[] {
  return (raw || '')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseAttributesText(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (raw || '').split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key && val) out[key] = val;
  }
  return out;
}

function formatAttributesText(map?: Record<string, string>): string {
  if (!map) return '';
  return Object.entries(map)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

export const BookCanonCodexWorkspace: React.FC<BookCanonCodexWorkspaceProps> = ({
  activeSection,
  onChangeSection,
  bookConfig,
  activeBook,
  activeStory,
  selectedCollection,
  characters = [],
  onUpdateBookCanonConfig,
  onUpdateStoryMemory,
}) => {
  const codex: BookCanonCodex = useMemo(
    () => ensureBookCanonCodex(bookConfig.codex),
    [bookConfig.codex]
  );
  const facets = useMemo(() => getCodexFacets(codex), [codex]);
  const charById = useMemo(
    () => new Map(codex.characters.map((c) => [c.id, c])),
    [codex.characters]
  );

  // Status banner
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Character Registry state
  const [charQuery, setCharQuery] = useState('');
  const [charRoleFilter, setCharRoleFilter] = useState<CodexCharacterNarrativeRole | 'all'>('all');
  const [charAffFilter, setCharAffFilter] = useState('all');
  const [charTagFilter, setCharTagFilter] = useState('all');
  const [selectedCharId, setSelectedCharId] = useState<string | null>(
    codex.characters[0]?.id || null
  );
  const [isEditingChar, setIsEditingChar] = useState(false);
  const [pendingDeleteImpact, setPendingDeleteImpact] = useState<CharacterDeletionImpact | null>(
    null
  );

  // Character Editor draft
  const [charDraftId, setCharDraftId] = useState<string | undefined>(undefined);
  const [charName, setCharName] = useState('');
  const [charAliases, setCharAliases] = useState('');
  const [charLinkedAssetId, setCharLinkedAssetId] = useState('');
  const [charAge, setCharAge] = useState('');
  const [charDemo, setCharDemo] = useState('');
  const [charRole, setCharRole] = useState<CodexCharacterNarrativeRole>('supporting');
  const [charAffiliations, setCharAffiliations] = useState('');
  const [charBackground, setCharBackground] = useState('');
  const [charPersonality, setCharPersonality] = useState('');
  const [charValues, setCharValues] = useState('');
  const [charMotivations, setCharMotivations] = useState('');
  const [charStrengths, setCharStrengths] = useState('');
  const [charWeaknesses, setCharWeaknesses] = useState('');
  const [charFears, setCharFears] = useState('');
  const [charSpeech, setCharSpeech] = useState('');
  const [charTendencies, setCharTendencies] = useState('');
  const [charBoundaries, setCharBoundaries] = useState('');
  const [charCustomAttrs, setCharCustomAttrs] = useState('');
  const [charTags, setCharTags] = useState('');
  const [charNotes, setCharNotes] = useState('');

  // Relationships Registry state
  const [relViewMode, setRelViewMode] = useState<'list' | 'graph'>('list');
  const [relQuery, setRelQuery] = useState('');
  const [relTypeFilter, setRelTypeFilter] = useState('all');
  const [relCharFilter, setRelCharFilter] = useState('all');
  const [graphFocusCharId, setGraphFocusCharId] = useState<string | null>(null);
  const [isEditingRel, setIsEditingRel] = useState(false);
  const [relDraftId, setRelDraftId] = useState<string | undefined>(undefined);
  const [relCharAId, setRelCharAId] = useState('');
  const [relCharBId, setRelCharBId] = useState('');
  const [relTypes, setRelTypes] = useState<string[]>(['Friend']);
  const [relCustomTypeInput, setRelCustomTypeInput] = useState('');
  const [relDesc, setRelDesc] = useState('');
  const [relPerspAB, setRelPerspAB] = useState('');
  const [relPerspBA, setRelPerspBA] = useState('');
  const [relSharedHistory, setRelSharedHistory] = useState('');
  const [relDynamics, setRelDynamics] = useState('');
  const [relBoundaries, setRelBoundaries] = useState('');
  const [relTags, setRelTags] = useState('');

  // World & Lore state
  const [loreQuery, setLoreQuery] = useState('');
  const [loreCatFilter, setLoreCatFilter] = useState<CodexWorldLoreCategory | 'all'>('all');
  const [isEditingLore, setIsEditingLore] = useState(false);
  const [loreDraftId, setLoreDraftId] = useState<string | undefined>(undefined);
  const [loreTitle, setLoreTitle] = useState('');
  const [loreCategory, setLoreCategory] = useState<CodexWorldLoreCategory>('world');
  const [loreSummary, setLoreSummary] = useState('');
  const [loreDetails, setLoreDetails] = useState('');
  const [loreRelatedCharIds, setLoreRelatedCharIds] = useState<string[]>([]);
  const [loreAttrs, setLoreAttrs] = useState('');
  const [loreTags, setLoreTags] = useState('');

  // Timeline & Events state
  const [timelineQuery, setTimelineQuery] = useState('');
  const [isEditingEvent, setIsEditingEvent] = useState(false);
  const [evtDraftId, setEvtDraftId] = useState<string | undefined>(undefined);
  const [evtTitle, setEvtTitle] = useState('');
  const [evtEraOrDate, setEvtEraOrDate] = useState('');
  const [evtOrder, setEvtOrder] = useState('');
  const [evtSummary, setEvtSummary] = useState('');
  const [evtDetails, setEvtDetails] = useState('');
  const [evtLocation, setEvtLocation] = useState('');
  const [evtConsequences, setEvtConsequences] = useState('');
  const [evtParticipantIds, setEvtParticipantIds] = useState<string[]>([]);
  const [evtTags, setEvtTags] = useState('');

  // General Canon Facts state
  const [factQuery, setFactQuery] = useState('');
  const [factScopeFilter, setFactScopeFilter] = useState<CodexGeneralFactScope | 'all'>('all');
  const [isEditingFact, setIsEditingFact] = useState(false);
  const [factDraftId, setFactDraftId] = useState<string | undefined>(undefined);
  const [factStatement, setFactStatement] = useState('');
  const [factScope, setFactScope] = useState<CodexGeneralFactScope>('world');
  const [factPriority, setFactPriority] = useState<'authoritative' | 'standard'>('authoritative');
  const [factRelatedCharIds, setFactRelatedCharIds] = useState<string[]>([]);
  const [factRelatedRelIds, setFactRelatedRelIds] = useState<string[]>([]);
  const [factSourceLabel, setFactSourceLabel] = useState('');
  const [factTags, setFactTags] = useState('');

  const persistCodex = async (nextCodex: BookCanonCodex, message?: string) => {
    const nextConfig: BookCanonConfig = {
      ...bookConfig,
      enabled: true,
      adherenceMode:
        bookConfig.adherenceMode === 'disabled' ? 'strict_canon' : bookConfig.adherenceMode,
      codex: nextCodex,
      updatedAt: Date.now(),
    };
    await onUpdateBookCanonConfig(nextConfig);
    if (message) {
      setStatusMessage({ type: 'success', text: message });
    }
  };

  // Non-destructive migration handler
  const handleMigrateExistingData = async (includeUniverse: boolean) => {
    try {
      const result = migrateExistingDataIntoCodex({
        existingCodex: codex,
        characterAssets: characters,
        activeStory,
        collection: includeUniverse ? selectedCollection : null,
        storyMemory: activeStory?.storyMemory || null,
        includeUniverseCollection: includeUniverse,
      });

      if (result.changed) {
        await persistCodex(result.codex);
        if (result.nextStoryMemory && result.audit.linkedMemoryRecords > 0 && onUpdateStoryMemory) {
          await onUpdateStoryMemory(result.nextStoryMemory);
        }
        if (!selectedCharId && result.codex.characters.length > 0) {
          setSelectedCharId(result.codex.characters[0].id);
        }
        setStatusMessage({
          type: 'success',
          text: `Non-destructive sync complete: +${result.audit.addedCharacters} characters, +${result.audit.addedRelationships} relationships, +${result.audit.addedWorldLore} lore, +${result.audit.addedTimelineEvents} timeline events, +${result.audit.addedGeneralFacts} facts (${result.audit.linkedMemoryRecords} Story Memory links). Existing data preserved.`,
        });
      } else {
        setStatusMessage({
          type: 'success',
          text: 'All existing book characters, continuity rules, and Story Memory links are already synchronized in the Codex.',
        });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Migration failed.' });
    }
  };

  // Filtered lists
  const filteredCharacters = useMemo(
    () =>
      filterCodexCharacters(codex, {
        query: charQuery,
        role: charRoleFilter,
        affiliation: charAffFilter,
        tag: charTagFilter,
      }),
    [codex, charQuery, charRoleFilter, charAffFilter, charTagFilter]
  );

  const activeCharacter = useMemo(() => {
    if (selectedCharId) {
      const found = charById.get(selectedCharId);
      if (found) return found;
    }
    return filteredCharacters[0] || codex.characters[0] || null;
  }, [selectedCharId, charById, filteredCharacters, codex.characters]);

  const activeCharConnections = useMemo(
    () => (activeCharacter ? getRelationshipsForCharacter(codex, activeCharacter.id) : []),
    [codex, activeCharacter]
  );

  const activeCharDynamicOverlay = useMemo(
    () =>
      activeCharacter
        ? getDynamicOverlayForCodexCharacter(activeCharacter, activeStory?.storyMemory)
        : { recentRelationshipDevelopments: [] },
    [activeCharacter, activeStory?.storyMemory]
  );

  const filteredRelationships = useMemo(
    () =>
      filterCodexRelationships(codex, {
        query: relQuery,
        relationshipType: relTypeFilter,
        characterId: relCharFilter,
      }),
    [codex, relQuery, relTypeFilter, relCharFilter]
  );

  const filteredWorldLore = useMemo(() => {
    const q = loreQuery.trim().toLowerCase();
    return codex.worldLore.filter((w) => {
      if (loreCatFilter !== 'all' && w.category !== loreCatFilter) return false;
      if (!q) return true;
      return `${w.title} ${w.summary} ${w.details || ''} ${w.tags.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [codex.worldLore, loreQuery, loreCatFilter]);

  const filteredTimelineEvents = useMemo(() => {
    const q = timelineQuery.trim().toLowerCase();
    return [...codex.timelineEvents]
      .filter((e) => {
        if (!q) return true;
        return `${e.title} ${e.eraOrDate || ''} ${e.summary} ${e.locationName || ''} ${e.consequences || ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const ao = typeof a.chronologicalOrder === 'number' ? a.chronologicalOrder : 999999;
        const bo = typeof b.chronologicalOrder === 'number' ? b.chronologicalOrder : 999999;
        if (ao !== bo) return ao - bo;
        return a.createdAt - b.createdAt;
      });
  }, [codex.timelineEvents, timelineQuery]);

  const filteredGeneralFacts = useMemo(() => {
    const q = factQuery.trim().toLowerCase();
    return codex.generalFacts.filter((f) => {
      if (factScopeFilter !== 'all' && f.scope !== factScopeFilter) return false;
      if (!q) return true;
      return `${f.statement} ${f.scope} ${f.sourceLabel || ''} ${f.tags.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [codex.generalFacts, factQuery, factScopeFilter]);

  // Open Character Editor
  const openCharacterEditor = (char?: CodexCharacterRecord) => {
    setPendingDeleteImpact(null);
    setCharDraftId(char?.id);
    setCharName(char?.name || '');
    setCharAliases((char?.aliases || []).join(', '));
    setCharLinkedAssetId(char?.linkedAssetId || '');
    setCharAge(char?.age || '');
    setCharDemo(char?.demographicDetails || '');
    setCharRole(char?.narrativeRole || 'supporting');
    setCharAffiliations((char?.affiliations || []).join(', '));
    setCharBackground(char?.backgroundHistory || '');
    setCharPersonality(char?.corePersonality || '');
    setCharValues(char?.valuesAndBeliefs || '');
    setCharMotivations(char?.motivationsAndAmbitions || '');
    setCharStrengths((char?.strengths || []).join(', '));
    setCharWeaknesses((char?.weaknesses || []).join(', '));
    setCharFears((char?.fearsAndInsecurities || []).join(', '));
    setCharSpeech(char?.speechPatternsAndVocabulary || '');
    setCharTendencies(char?.behaviouralTendencies || '');
    setCharBoundaries((char?.boundariesAndConstraints || []).join('\n'));
    setCharCustomAttrs(formatAttributesText(char?.customAttributes));
    setCharTags((char?.tags || []).join(', '));
    setCharNotes(char?.notes || '');
    setIsEditingChar(true);
  };

  const handleSaveCharacter = async () => {
    try {
      const { codex: nextCodex, character } = upsertCodexCharacter(codex, {
        id: charDraftId,
        name: charName,
        aliases: splitCommaOrLineList(charAliases),
        linkedAssetId: charLinkedAssetId || undefined,
        age: charAge,
        demographicDetails: charDemo,
        narrativeRole: charRole,
        affiliations: splitCommaOrLineList(charAffiliations),
        backgroundHistory: charBackground,
        corePersonality: charPersonality,
        valuesAndBeliefs: charValues,
        motivationsAndAmbitions: charMotivations,
        strengths: splitCommaOrLineList(charStrengths),
        weaknesses: splitCommaOrLineList(charWeaknesses),
        fearsAndInsecurities: splitCommaOrLineList(charFears),
        speechPatternsAndVocabulary: charSpeech,
        behaviouralTendencies: charTendencies,
        boundariesAndConstraints: splitLineList(charBoundaries),
        customAttributes: parseAttributesText(charCustomAttrs),
        tags: splitCommaOrLineList(charTags),
        notes: charNotes,
      });
      await persistCodex(
        nextCodex,
        charDraftId ? `Updated character "${character.name}".` : `Added "${character.name}" to Character Registry.`
      );
      setSelectedCharId(character.id);
      setIsEditingChar(false);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Could not save character.' });
    }
  };

  const handleConfirmDeleteCharacter = async (characterId: string) => {
    const { codex: nextCodex, impact } = deleteCodexCharacter(codex, characterId);
    await persistCodex(
      nextCodex,
      `Deleted "${impact.characterName}" and cleanly removed ${impact.affectedRelationshipIds.length} linked relationship(s).`
    );
    setPendingDeleteImpact(null);
    setIsEditingChar(false);
    setSelectedCharId(nextCodex.characters[0]?.id || null);
  };

  // Open Relationship Editor
  const openRelationshipEditor = (
    rel?: CodexRelationshipRecord,
    preselectCharAId?: string
  ) => {
    setRelDraftId(rel?.id);
    const defaultA = rel?.characterAId || preselectCharAId || codex.characters[0]?.id || '';
    const defaultB =
      rel?.characterBId ||
      codex.characters.find((c) => c.id !== defaultA)?.id ||
      '';
    setRelCharAId(defaultA);
    setRelCharBId(defaultB);
    setRelTypes(rel?.relationshipTypes?.length ? [...rel.relationshipTypes] : ['Friend']);
    setRelCustomTypeInput('');
    setRelDesc(rel?.description || '');
    setRelPerspAB(rel?.perspectiveAtoB || '');
    setRelPerspBA(rel?.perspectiveBtoA || '');
    setRelSharedHistory(rel?.sharedHistory || '');
    setRelDynamics(rel?.establishedDynamics || '');
    setRelBoundaries(rel?.boundariesAndTensions || '');
    setRelTags((rel?.tags || []).join(', '));
    setIsEditingRel(true);
    onChangeSection('relationships');
  };

  const toggleRelationshipType = (label: string) => {
    setRelTypes((prev) =>
      prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]
    );
  };

  const addCustomRelationshipType = () => {
    const clean = relCustomTypeInput.trim();
    if (!clean) return;
    if (!relTypes.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setRelTypes((prev) => [...prev, clean]);
    }
    setRelCustomTypeInput('');
  };

  const handleSaveRelationship = async () => {
    try {
      const { codex: nextCodex } = upsertCodexRelationship(codex, {
        id: relDraftId,
        characterAId: relCharAId,
        characterBId: relCharBId,
        relationshipTypes: relTypes,
        description: relDesc,
        perspectiveAtoB: relPerspAB,
        perspectiveBtoA: relPerspBA,
        sharedHistory: relSharedHistory,
        establishedDynamics: relDynamics,
        boundariesAndTensions: relBoundaries,
        tags: splitCommaOrLineList(relTags),
      });
      await persistCodex(
        nextCodex,
        relDraftId ? 'Updated canonical relationship.' : 'Added relationship to Relationship Registry.'
      );
      setIsEditingRel(false);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Could not save relationship.' });
    }
  };

  const handleDeleteRelationship = async (relationshipId: string) => {
    const nextCodex = deleteCodexRelationship(codex, relationshipId);
    await persistCodex(nextCodex, 'Removed relationship from Codex.');
  };

  // World & Lore Editor
  const openLoreEditor = (item?: CodexWorldLoreRecord) => {
    setLoreDraftId(item?.id);
    setLoreTitle(item?.title || '');
    setLoreCategory(item?.category || 'world');
    setLoreSummary(item?.summary || '');
    setLoreDetails(item?.details || '');
    setLoreRelatedCharIds(item?.relatedCharacterIds || []);
    setLoreAttrs(formatAttributesText(item?.customAttributes));
    setLoreTags((item?.tags || []).join(', '));
    setIsEditingLore(true);
  };

  const handleSaveLore = async () => {
    try {
      const { codex: nextCodex, entry } = upsertCodexWorldLore(codex, {
        id: loreDraftId,
        title: loreTitle,
        category: loreCategory,
        summary: loreSummary,
        details: loreDetails,
        relatedCharacterIds: loreRelatedCharIds,
        customAttributes: parseAttributesText(loreAttrs),
        tags: splitCommaOrLineList(loreTags),
      });
      await persistCodex(nextCodex, `Saved World & Lore entry "${entry.title}".`);
      setIsEditingLore(false);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Could not save World & Lore entry.' });
    }
  };

  // Timeline Editor
  const openEventEditor = (evt?: CodexTimelineEventRecord) => {
    setEvtDraftId(evt?.id);
    setEvtTitle(evt?.title || '');
    setEvtEraOrDate(evt?.eraOrDate || '');
    setEvtOrder(typeof evt?.chronologicalOrder === 'number' ? String(evt.chronologicalOrder) : '');
    setEvtSummary(evt?.summary || '');
    setEvtDetails(evt?.details || '');
    setEvtLocation(evt?.locationName || '');
    setEvtConsequences(evt?.consequences || '');
    setEvtParticipantIds(evt?.participantCharacterIds || []);
    setEvtTags((evt?.tags || []).join(', '));
    setIsEditingEvent(true);
  };

  const handleSaveEvent = async () => {
    try {
      const parsedOrder = evtOrder.trim() ? Number(evtOrder.trim()) : undefined;
      const { codex: nextCodex, event } = upsertCodexTimelineEvent(codex, {
        id: evtDraftId,
        title: evtTitle,
        eraOrDate: evtEraOrDate,
        chronologicalOrder: Number.isFinite(parsedOrder) ? parsedOrder : undefined,
        summary: evtSummary,
        details: evtDetails,
        locationName: evtLocation,
        consequences: evtConsequences,
        participantCharacterIds: evtParticipantIds,
        tags: splitCommaOrLineList(evtTags),
      });
      await persistCodex(nextCodex, `Saved Timeline event "${event.title}".`);
      setIsEditingEvent(false);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Could not save Timeline event.' });
    }
  };

  // General Fact Editor
  const openFactEditor = (fact?: CodexGeneralFactRecord) => {
    setFactDraftId(fact?.id);
    setFactStatement(fact?.statement || '');
    setFactScope(fact?.scope || 'world');
    setFactPriority(fact?.priority || 'authoritative');
    setFactRelatedCharIds(fact?.relatedCharacterIds || []);
    setFactRelatedRelIds(fact?.relatedRelationshipIds || []);
    setFactSourceLabel(fact?.sourceLabel || '');
    setFactTags((fact?.tags || []).join(', '));
    setIsEditingFact(true);
  };

  const handleSaveFact = async () => {
    try {
      const { codex: nextCodex } = upsertCodexGeneralFact(codex, {
        id: factDraftId,
        statement: factStatement,
        scope: factScope,
        priority: factPriority,
        relatedCharacterIds: factRelatedCharIds,
        relatedRelationshipIds: factRelatedRelIds,
        sourceLabel: factSourceLabel,
        tags: splitCommaOrLineList(factTags),
      });
      await persistCodex(nextCodex, 'Saved General Canon Fact.');
      setIsEditingFact(false);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Could not save Canon Fact.' });
    }
  };

  const jumpToCharacterProfile = (characterId: string) => {
    setSelectedCharId(characterId);
    setIsEditingChar(false);
    setPendingDeleteImpact(null);
    onChangeSection('characters');
  };

  const toggleIdInList = (
    list: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    id: string
  ) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const legacyContinuityRules = activeStory?.extractedContinuityRules || [];

  return (
    <div className="space-y-4">
      {/* Top Status & Non-Destructive Sync Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
          <div>
            <div className="text-xs font-semibold text-slate-100">
              Book Canon Codex{activeBook?.title ? ` · ${activeBook.title}` : ''}
            </div>
            <div className="text-[11px] text-slate-400">
              {codex.characters.length} characters · {codex.relationships.length} relationships ·{' '}
              {codex.worldLore.length} world & lore · {codex.timelineEvents.length} timeline ·{' '}
              {codex.generalFacts.length} general facts
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleMigrateExistingData(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/40 text-indigo-200 text-xs font-medium transition-colors"
            title="Non-destructively import book Character Assets, Story Bible profiles, continuity rules, and link Story Memory IDs"
          >
            <Database className="w-3.5 h-3.5" />
            Sync Book Data
          </button>
          {selectedCollection && (
            <button
              type="button"
              onClick={() => handleMigrateExistingData(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-medium transition-colors"
              title={`Also import entries from linked universe collection "${selectedCollection.name}" without overwriting existing edits`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Import Universe ({selectedCollection.name})
            </button>
          )}
        </div>
      </div>

      {statusMessage && (
        <div
          className={`flex items-start justify-between gap-2 rounded-xl px-4 py-2.5 text-xs border ${
            statusMessage.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-slate-400 hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ============================================================
          SECTION 1: CHARACTER REGISTRY
         ============================================================ */}
      {activeSection === 'characters' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={charQuery}
                onChange={(e) => setCharQuery(e.target.value)}
                placeholder="Search characters by name, alias, personality, affiliation, tag..."
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500/60"
              />
            </div>
            <select
              value={charRoleFilter}
              onChange={(e) =>
                setCharRoleFilter(e.target.value as CodexCharacterNarrativeRole | 'all')
              }
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Roles</option>
              {CODEX_NARRATIVE_ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            {facets.affiliations.length > 0 && (
              <select
                value={charAffFilter}
                onChange={(e) => setCharAffFilter(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="all">All Affiliations</option>
                {facets.affiliations.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            )}
            {facets.characterTags.length > 0 && (
              <select
                value={charTagFilter}
                onChange={(e) => setCharTagFilter(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="all">All Tags</option>
                {facets.characterTags.map((t) => (
                  <option key={t} value={t}>
                    #{t}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => openCharacterEditor()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Character
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left Character List */}
            <div className="lg:col-span-4 space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {filteredCharacters.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center space-y-2">
                  <User className="w-7 h-7 text-slate-500 mx-auto" />
                  <p className="text-xs font-medium text-slate-300">No characters found</p>
                  <p className="text-[11px] text-slate-500">
                    Click &ldquo;Add Character&rdquo; or &ldquo;Sync Book Data&rdquo; above to populate your Character Registry.
                  </p>
                </div>
              ) : (
                filteredCharacters.map((char) => {
                  const isSelected = activeCharacter?.id === char.id && !isEditingChar;
                  const relCount = getRelationshipsForCharacter(codex, char.id).length;
                  return (
                    <button
                      key={char.id}
                      type="button"
                      onClick={() => {
                        setSelectedCharId(char.id);
                        setIsEditingChar(false);
                        setPendingDeleteImpact(null);
                      }}
                      className={`w-full text-left rounded-xl border p-3 transition-colors space-y-1.5 ${
                        isSelected
                          ? 'bg-amber-500/10 border-amber-500/50'
                          : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-100 truncate">
                            {char.name}
                          </div>
                          {char.aliases.length > 0 && (
                            <div className="text-[10px] text-slate-400 truncate">
                              aka {char.aliases.join(', ')}
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700 shrink-0">
                          {char.narrativeRole}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                        {char.affiliations.slice(0, 2).map((a) => (
                          <span
                            key={a}
                            className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300"
                          >
                            {a}
                          </span>
                        ))}
                        <span className="ml-auto inline-flex items-center gap-1 text-indigo-300">
                          <ArrowLeftRight className="w-3 h-3" />
                          {relCount}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Right Character Profile / Editor */}
            <div className="lg:col-span-8 rounded-xl border border-slate-800 bg-slate-900/60 p-4 max-h-[540px] overflow-y-auto">
              {isEditingChar ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                    <h4 className="text-sm font-bold text-slate-100">
                      {charDraftId ? 'Edit Character Profile' : 'Create Character Profile'}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setIsEditingChar(false)}
                      className="text-xs text-slate-400 hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Canonical Name *
                      </label>
                      <input
                        value={charName}
                        onChange={(e) => setCharName(e.target.value)}
                        placeholder="e.g., Blaise Zabini"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Aliases / Titles (comma-separated)
                      </label>
                      <input
                        value={charAliases}
                        onChange={(e) => setCharAliases(e.target.value)}
                        placeholder="e.g., Zabini, Mr. Zabini"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Narrative Role
                      </label>
                      <select
                        value={charRole}
                        onChange={(e) =>
                          setCharRole(e.target.value as CodexCharacterNarrativeRole)
                        }
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      >
                        {CODEX_NARRATIVE_ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Linked Character Asset (optional)
                      </label>
                      <select
                        value={charLinkedAssetId}
                        onChange={(e) => setCharLinkedAssetId(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      >
                        <option value="">Not linked to sprite asset</option>
                        {characters.map((asset) => (
                          <option key={asset.id} value={asset.id}>
                            {asset.name} ({asset.id})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Age
                      </label>
                      <input
                        value={charAge}
                        onChange={(e) => setCharAge(e.target.value)}
                        placeholder="e.g., 16 (Sixth Year)"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Demographic Details
                      </label>
                      <input
                        value={charDemo}
                        onChange={(e) => setCharDemo(e.target.value)}
                        placeholder="e.g., Pure-blood wizard, British-Italian heritage"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Affiliations & Groups (comma-separated)
                    </label>
                    <input
                      value={charAffiliations}
                      onChange={(e) => setCharAffiliations(e.target.value)}
                      placeholder="e.g., Slytherin, Slug Club"
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Background & History
                    </label>
                    <textarea
                      rows={2}
                      value={charBackground}
                      onChange={(e) => setCharBackground(e.target.value)}
                      placeholder="Canonical upbringing, past turning points, family history..."
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Core Personality
                      </label>
                      <textarea
                        rows={2}
                        value={charPersonality}
                        onChange={(e) => setCharPersonality(e.target.value)}
                        placeholder="Foundational temperament (stable across temporary moods)..."
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Values & Beliefs
                      </label>
                      <textarea
                        rows={2}
                        value={charValues}
                        onChange={(e) => setCharValues(e.target.value)}
                        placeholder="Core convictions, moral compass, worldview..."
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Motivations & Ambitions
                      </label>
                      <textarea
                        rows={2}
                        value={charMotivations}
                        onChange={(e) => setCharMotivations(e.target.value)}
                        placeholder="What drives their decisions..."
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Speech Patterns & Vocabulary
                      </label>
                      <textarea
                        rows={2}
                        value={charSpeech}
                        onChange={(e) => setCharSpeech(e.target.value)}
                        placeholder="Cadence, formality, idioms, verbal tells..."
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Strengths (comma-separated)
                      </label>
                      <input
                        value={charStrengths}
                        onChange={(e) => setCharStrengths(e.target.value)}
                        placeholder="Composed, observant"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Weaknesses (comma-separated)
                      </label>
                      <input
                        value={charWeaknesses}
                        onChange={(e) => setCharWeaknesses(e.target.value)}
                        placeholder="Detached, guarded"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Fears & Insecurities
                      </label>
                      <input
                        value={charFears}
                        onChange={(e) => setCharFears(e.target.value)}
                        placeholder="Loss of control, vulnerability"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Behavioural Tendencies
                    </label>
                    <textarea
                      rows={2}
                      value={charTendencies}
                      onChange={(e) => setCharTendencies(e.target.value)}
                      placeholder="How they react under stress, handle conflict, or show affection..."
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-amber-300 mb-1">
                      Character Boundaries & Constraints (one per line)
                    </label>
                    <textarea
                      rows={2}
                      value={charBoundaries}
                      onChange={(e) => setCharBoundaries(e.target.value)}
                      placeholder="Hard rules the AI must not violate without explicit narrative justification..."
                      className="w-full bg-slate-950 border border-amber-500/35 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Custom Attributes (Key: Value, one per line)
                      </label>
                      <textarea
                        rows={2}
                        value={charCustomAttrs}
                        onChange={(e) => setCharCustomAttrs(e.target.value)}
                        placeholder={'House: Slytherin\nWand: Ebony, 11 inches'}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 font-mono"
                      />
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                          Custom Tags / Categories (comma-separated)
                        </label>
                        <input
                          value={charTags}
                          onChange={(e) => setCharTags(e.target.value)}
                          placeholder="e.g., Slytherin Inner Circle, Confidant"
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                          Author Notes
                        </label>
                        <input
                          value={charNotes}
                          onChange={(e) => setCharNotes(e.target.value)}
                          placeholder="Optional private notes..."
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => setIsEditingChar(false)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveCharacter}
                      className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                    >
                      Save Character
                    </button>
                  </div>
                </div>
              ) : activeCharacter ? (
                <div className="space-y-4">
                  {/* Profile Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-slate-100">
                          {activeCharacter.name}
                        </h3>
                        <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-200">
                          {activeCharacter.narrativeRole}
                        </span>
                        {activeCharacter.linkedAssetId && (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 inline-flex items-center gap-1">
                            <Link2 className="w-3 h-3" /> Linked Asset
                          </span>
                        )}
                      </div>
                      {activeCharacter.aliases.length > 0 && (
                        <p className="text-xs text-slate-400 mt-0.5">
                          Aliases: {activeCharacter.aliases.join(', ')}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-slate-300">
                        {activeCharacter.age && <span>Age: {activeCharacter.age}</span>}
                        {activeCharacter.demographicDetails && (
                          <span>· {activeCharacter.demographicDetails}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openCharacterEditor(activeCharacter)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingDeleteImpact(
                            getCharacterDeletionImpact(codex, activeCharacter.id)
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Safe Deletion Impact Confirmation */}
                  {pendingDeleteImpact &&
                    pendingDeleteImpact.characterId === activeCharacter.id && (
                      <div className="rounded-xl border border-rose-500/50 bg-rose-500/10 p-3 space-y-2">
                        <div className="flex items-start gap-2 text-xs text-rose-200">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <div>
                            <p className="font-semibold">
                              Delete &ldquo;{pendingDeleteImpact.characterName}&rdquo;?
                            </p>
                            <p className="text-[11px] text-rose-200/80 mt-0.5">
                              This will cleanly remove{' '}
                              <strong>
                                {pendingDeleteImpact.affectedRelationshipIds.length} relationship(s)
                              </strong>{' '}
                              and unlink references from {pendingDeleteImpact.affectedWorldLoreCount}{' '}
                              lore, {pendingDeleteImpact.affectedTimelineEventCount} timeline, and{' '}
                              {pendingDeleteImpact.affectedGeneralFactCount} fact entries.
                            </p>
                          </div>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setPendingDeleteImpact(null)}
                            className="px-2.5 py-1 rounded bg-slate-800 text-xs text-slate-200"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConfirmDeleteCharacter(activeCharacter.id)}
                            className="px-3 py-1 rounded bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white"
                          >
                            Confirm Delete
                          </button>
                        </div>
                      </div>
                    )}

                  {/* Affiliations & Custom Attributes */}
                  {(activeCharacter.affiliations.length > 0 ||
                    Object.keys(activeCharacter.customAttributes || {}).length > 0 ||
                    activeCharacter.tags.length > 0) && (
                    <div className="flex flex-wrap gap-1.5">
                      {activeCharacter.affiliations.map((a) => (
                        <span
                          key={a}
                          className="text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-200"
                        >
                          {a}
                        </span>
                      ))}
                      {Object.entries(activeCharacter.customAttributes || {}).map(([k, v]) => (
                        <span
                          key={k}
                          className="text-[11px] px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200"
                        >
                          <span className="text-slate-400">{k}:</span> {v}
                        </span>
                      ))}
                      {activeCharacter.tags.map((t) => (
                        <span
                          key={t}
                          className="text-[10px] px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-400"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Structured Identity Sections */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {activeCharacter.corePersonality && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 mb-1">
                          Core Personality
                        </div>
                        <p className="text-slate-200 leading-relaxed">
                          {activeCharacter.corePersonality}
                        </p>
                      </div>
                    )}
                    {activeCharacter.valuesAndBeliefs && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 mb-1">
                          Values & Beliefs
                        </div>
                        <p className="text-slate-200 leading-relaxed">
                          {activeCharacter.valuesAndBeliefs}
                        </p>
                      </div>
                    )}
                    {activeCharacter.motivationsAndAmbitions && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 mb-1">
                          Motivations & Ambitions
                        </div>
                        <p className="text-slate-200 leading-relaxed">
                          {activeCharacter.motivationsAndAmbitions}
                        </p>
                      </div>
                    )}
                    {activeCharacter.speechPatternsAndVocabulary && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 mb-1">
                          Speech Patterns & Vocabulary
                        </div>
                        <p className="text-slate-200 leading-relaxed">
                          {activeCharacter.speechPatternsAndVocabulary}
                        </p>
                      </div>
                    )}
                    {activeCharacter.behaviouralTendencies && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 md:col-span-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 mb-1">
                          Behavioural Tendencies
                        </div>
                        <p className="text-slate-200 leading-relaxed">
                          {activeCharacter.behaviouralTendencies}
                        </p>
                      </div>
                    )}
                    {activeCharacter.backgroundHistory && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 md:col-span-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                          Background & History
                        </div>
                        <p className="text-slate-300 leading-relaxed">
                          {activeCharacter.backgroundHistory}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Strengths / Weaknesses / Fears */}
                  {(activeCharacter.strengths.length > 0 ||
                    activeCharacter.weaknesses.length > 0 ||
                    activeCharacter.fearsAndInsecurities.length > 0) && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
                        <div className="text-[10px] font-semibold uppercase text-emerald-300 mb-1">
                          Strengths
                        </div>
                        <div className="text-slate-300">
                          {activeCharacter.strengths.join(', ') || '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
                        <div className="text-[10px] font-semibold uppercase text-orange-300 mb-1">
                          Weaknesses
                        </div>
                        <div className="text-slate-300">
                          {activeCharacter.weaknesses.join(', ') || '—'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
                        <div className="text-[10px] font-semibold uppercase text-rose-300 mb-1">
                          Fears & Insecurities
                        </div>
                        <div className="text-slate-300">
                          {activeCharacter.fearsAndInsecurities.join(', ') || '—'}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Hard Character Boundaries & Constraints */}
                  {activeCharacter.boundariesAndConstraints.length > 0 && (
                    <div className="rounded-lg border border-amber-500/35 bg-amber-500/5 p-3 space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5" />
                        Character Boundaries & Hard Constraints
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-amber-100/90">
                        {activeCharacter.boundariesAndConstraints.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Dynamic StoryMemoryState Overlay (Clearly separated from static Canon) */}
                  {(activeCharDynamicOverlay.knowledgeState ||
                    activeCharDynamicOverlay.dynamicState) && (
                    <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 space-y-1.5 text-xs">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                        Dynamic Story Memory State (Runtime — Separate from Static Canon)
                      </div>
                      {activeCharDynamicOverlay.dynamicState?.currentEmotionalState && (
                        <p className="text-slate-200">
                          <span className="text-slate-400">Current State: </span>
                          {activeCharDynamicOverlay.dynamicState.currentEmotionalState}
                        </p>
                      )}
                      {activeCharDynamicOverlay.knowledgeState && (
                        <div className="text-[11px] text-slate-300 space-y-1">
                          <div>
                            Known Facts:{' '}
                            <strong>
                              {activeCharDynamicOverlay.knowledgeState.knownFacts.length}
                            </strong>{' '}
                            · Unaware Of:{' '}
                            <strong>
                              {activeCharDynamicOverlay.knowledgeState.unawareOf.length}
                            </strong>{' '}
                            · Obligations:{' '}
                            <strong>
                              {activeCharDynamicOverlay.knowledgeState.obligations.length}
                            </strong>
                          </div>
                          {activeCharDynamicOverlay.knowledgeState.unawareOf.length > 0 && (
                            <div className="text-rose-200/90">
                              Unaware of:{' '}
                              {activeCharDynamicOverlay.knowledgeState.unawareOf.slice(-3).join('; ')}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Connected Relationships (Cross-navigation!) */}
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                        <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-400" />
                        Connected Relationships ({activeCharConnections.length})
                      </h4>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setGraphFocusCharId(activeCharacter.id);
                            setRelViewMode('graph');
                            onChangeSection('relationships');
                          }}
                          className="text-[11px] text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1"
                        >
                          <GitBranch className="w-3 h-3" /> View in Graph
                        </button>
                        <button
                          type="button"
                          onClick={() => openRelationshipEditor(undefined, activeCharacter.id)}
                          className="text-[11px] text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 font-medium"
                        >
                          <Plus className="w-3 h-3" /> Add Relationship
                        </button>
                      </div>
                    </div>

                    {activeCharConnections.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No canonical relationships recorded for {activeCharacter.name} yet.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {activeCharConnections.map((conn) => (
                          <div
                            key={conn.relationship.id}
                            className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => jumpToCharacterProfile(conn.otherCharacter.id)}
                                  className="text-xs font-bold text-amber-200 hover:underline inline-flex items-center gap-1"
                                >
                                  <Eye className="w-3 h-3" />
                                  {conn.otherCharacter.name}
                                </button>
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
                              </div>
                              <button
                                type="button"
                                onClick={() => openRelationshipEditor(conn.relationship)}
                                className="text-[11px] text-slate-400 hover:text-slate-200"
                              >
                                Edit Link
                              </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                              {conn.perspectiveFromThis && (
                                <div className="rounded bg-slate-900/90 p-2 border border-slate-800 text-slate-300">
                                  <span className="font-semibold text-sky-300">
                                    {activeCharacter.name} → {conn.otherCharacter.name}:{' '}
                                  </span>
                                  {conn.perspectiveFromThis}
                                </div>
                              )}
                              {conn.perspectiveFromOther && (
                                <div className="rounded bg-slate-900/90 p-2 border border-slate-800 text-slate-300">
                                  <span className="font-semibold text-rose-300">
                                    {conn.otherCharacter.name} → {activeCharacter.name}:{' '}
                                  </span>
                                  {conn.perspectiveFromOther}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center space-y-2 text-slate-400">
                  <Users className="w-8 h-8 text-slate-600" />
                  <p className="text-xs font-medium text-slate-300">
                    Select a character or create your first Character Registry profile.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          SECTION 2: RELATIONSHIP REGISTRY & GRAPH
         ============================================================ */}
      {activeSection === 'relationships' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={relQuery}
                  onChange={(e) => setRelQuery(e.target.value)}
                  placeholder="Search relationships, dynamics, asymmetric perspectives..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500"
                />
              </div>
              <select
                value={relCharFilter}
                onChange={(e) => setRelCharFilter(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="all">All Characters</option>
                {codex.characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {facets.relationshipTypes.length > 0 && (
                <select
                  value={relTypeFilter}
                  onChange={(e) => setRelTypeFilter(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="all">All Types</option>
                  {facets.relationshipTypes.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setRelViewMode('list')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    relViewMode === 'list'
                      ? 'bg-slate-800 text-amber-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  List
                </button>
                <button
                  type="button"
                  onClick={() => setRelViewMode('graph')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    relViewMode === 'graph'
                      ? 'bg-slate-800 text-amber-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  Graph
                </button>
              </div>
              <button
                type="button"
                disabled={codex.characters.length < 2}
                onClick={() => openRelationshipEditor()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Relationship
              </button>
            </div>
          </div>

          {/* Relationship Editor Drawer */}
          {isEditingRel && (
            <div className="rounded-xl border border-amber-500/40 bg-slate-900/90 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h4 className="text-sm font-bold text-amber-200">
                  {relDraftId ? 'Edit Relationship' : 'Create Structured Relationship'}
                </h4>
                <button
                  type="button"
                  onClick={() => setIsEditingRel(false)}
                  className="text-xs text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Character A *
                  </label>
                  <select
                    value={relCharAId}
                    onChange={(e) => setRelCharAId(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  >
                    {codex.characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Character B *
                  </label>
                  <select
                    value={relCharBId}
                    onChange={(e) => setRelCharBId(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  >
                    {codex.characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Multi-type overlapping relationship tags */}
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold text-slate-300">
                  Relationship Types (select multiple for overlapping dynamics, e.g. Sibling + Rival + Reluctant Ally)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {relTypes.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/40 text-indigo-100 text-[11px]"
                    >
                      {t}
                      <button
                        type="button"
                        onClick={() => toggleRelationshipType(t)}
                        className="hover:text-rose-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1">
                  {COMMON_RELATIONSHIP_TYPE_SUGGESTIONS.filter((s) => !relTypes.includes(s))
                    .slice(0, 14)
                    .map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => toggleRelationshipType(sug)}
                        className="text-[10px] px-2 py-0.5 rounded bg-slate-950 border border-slate-800 hover:border-indigo-500/40 text-slate-400 hover:text-slate-200"
                      >
                        + {sug}
                      </button>
                    ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={relCustomTypeInput}
                    onChange={(e) => setRelCustomTypeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCustomRelationshipType();
                      }
                    }}
                    placeholder="Add custom relationship type..."
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1 text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={addCustomRelationshipType}
                    className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                  >
                    Add Type
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Established Relationship Description
                </label>
                <textarea
                  rows={2}
                  value={relDesc}
                  onChange={(e) => setRelDesc(e.target.value)}
                  placeholder="Canonical overview of how they know each other and where they stand..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
              </div>

              {/* Asymmetric Individual Perspectives */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-sky-300 mb-1">
                    {charById.get(relCharAId)?.name || 'Character A'} →{' '}
                    {charById.get(relCharBId)?.name || 'Character B'} Perspective (Asymmetric)
                  </label>
                  <textarea
                    rows={2}
                    value={relPerspAB}
                    onChange={(e) => setRelPerspAB(e.target.value)}
                    placeholder="How Character A genuinely feels about and treats Character B (does not have to be mutual)..."
                    className="w-full bg-slate-950 border border-sky-500/30 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-rose-300 mb-1">
                    {charById.get(relCharBId)?.name || 'Character B'} →{' '}
                    {charById.get(relCharAId)?.name || 'Character A'} Perspective (Asymmetric)
                  </label>
                  <textarea
                    rows={2}
                    value={relPerspBA}
                    onChange={(e) => setRelPerspBA(e.target.value)}
                    placeholder="How Character B genuinely feels about and treats Character A (independent of A's feelings)..."
                    className="w-full bg-slate-950 border border-rose-500/30 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Shared History
                  </label>
                  <textarea
                    rows={2}
                    value={relSharedHistory}
                    onChange={(e) => setRelSharedHistory(e.target.value)}
                    placeholder="Canonical shared past (or explicitly state no prior history)..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Established Dynamics
                  </label>
                  <textarea
                    rows={2}
                    value={relDynamics}
                    onChange={(e) => setRelDynamics(e.target.value)}
                    placeholder="Banter, power balance, unspoken routines..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Boundaries & Tensions
                  </label>
                  <textarea
                    rows={2}
                    value={relBoundaries}
                    onChange={(e) => setRelBoundaries(e.target.value)}
                    placeholder="Sore spots, lines neither will cross, hidden resentments..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  value={relTags}
                  onChange={(e) => setRelTags(e.target.value)}
                  placeholder="e.g., slow-burn, family-politics"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsEditingRel(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveRelationship}
                  className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                >
                  Save Relationship
                </button>
              </div>
            </div>
          )}

          {relViewMode === 'graph' ? (
            <CodexRelationshipGraph
              codex={codex}
              selectedCharacterId={graphFocusCharId}
              onSelectCharacter={setGraphFocusCharId}
              onInspectCharacterProfile={jumpToCharacterProfile}
              onEditRelationship={(rel) => openRelationshipEditor(rel)}
              onCreateRelationshipForCharacter={(cid) => openRelationshipEditor(undefined, cid)}
            />
          ) : filteredRelationships.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center space-y-2">
              <ArrowLeftRight className="w-8 h-8 text-slate-500 mx-auto" />
              <p className="text-xs font-medium text-slate-300">No relationships recorded yet</p>
              <p className="text-[11px] text-slate-500">
                {codex.characters.length < 2
                  ? 'Add at least two characters in the Characters tab to create structured asymmetric relationships.'
                  : 'Click "Add Relationship" to define overlapping dynamics and independent A → B and B → A perspectives.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[500px] overflow-y-auto pr-1">
              {filteredRelationships.map((rel) => {
                const charA = charById.get(rel.characterAId);
                const charB = charById.get(rel.characterBId);
                return (
                  <div
                    key={rel.id}
                    className="rounded-xl border border-slate-800 bg-slate-900/65 p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center flex-wrap gap-1.5 text-xs font-bold">
                        <button
                          type="button"
                          onClick={() => charA && jumpToCharacterProfile(charA.id)}
                          className="text-amber-200 hover:underline"
                        >
                          {charA?.name || rel.characterAId}
                        </button>
                        <ArrowLeftRight className="w-3.5 h-3.5 text-slate-500" />
                        <button
                          type="button"
                          onClick={() => charB && jumpToCharacterProfile(charB.id)}
                          className="text-amber-200 hover:underline"
                        >
                          {charB?.name || rel.characterBId}
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openRelationshipEditor(rel)}
                          className="p-1 text-slate-400 hover:text-slate-100"
                          title="Edit relationship"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRelationship(rel.id)}
                          className="p-1 text-slate-400 hover:text-rose-300"
                          title="Delete relationship"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {rel.relationshipTypes.map((t) => (
                        <span
                          key={t}
                          className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/35 text-indigo-200"
                        >
                          {t}
                        </span>
                      ))}
                    </div>

                    {rel.description && (
                      <p className="text-xs text-slate-300 leading-relaxed">{rel.description}</p>
                    )}

                    {(rel.perspectiveAtoB || rel.perspectiveBtoA) && (
                      <div className="grid grid-cols-1 gap-1.5 text-[11px]">
                        {rel.perspectiveAtoB && (
                          <div className="rounded-lg bg-slate-950/80 border border-sky-500/20 p-2 text-slate-300">
                            <span className="font-semibold text-sky-300">
                              {charA?.name} → {charB?.name}:{' '}
                            </span>
                            {rel.perspectiveAtoB}
                          </div>
                        )}
                        {rel.perspectiveBtoA && (
                          <div className="rounded-lg bg-slate-950/80 border border-rose-500/20 p-2 text-slate-300">
                            <span className="font-semibold text-rose-300">
                              {charB?.name} → {charA?.name}:{' '}
                            </span>
                            {rel.perspectiveBtoA}
                          </div>
                        )}
                      </div>
                    )}

                    {(rel.sharedHistory || rel.establishedDynamics || rel.boundariesAndTensions) && (
                      <div className="text-[11px] text-slate-400 space-y-1 pt-1 border-t border-slate-800/80">
                        {rel.sharedHistory && (
                          <div>
                            <span className="text-slate-300 font-semibold">History: </span>
                            {rel.sharedHistory}
                          </div>
                        )}
                        {rel.establishedDynamics && (
                          <div>
                            <span className="text-slate-300 font-semibold">Dynamics: </span>
                            {rel.establishedDynamics}
                          </div>
                        )}
                        {rel.boundariesAndTensions && (
                          <div>
                            <span className="text-amber-300 font-semibold">Tensions: </span>
                            {rel.boundariesAndTensions}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          SECTION 3: WORLD & LORE
         ============================================================ */}
      {activeSection === 'world_lore' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={loreQuery}
                onChange={(e) => setLoreQuery(e.target.value)}
                placeholder="Search world, factions, locations, magic rules..."
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200"
              />
            </div>
            <select
              value={loreCatFilter}
              onChange={(e) => setLoreCatFilter(e.target.value as CodexWorldLoreCategory | 'all')}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Categories</option>
              {CODEX_WORLD_LORE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => openLoreEditor()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Add World & Lore
            </button>
          </div>

          {isEditingLore && (
            <div className="rounded-xl border border-amber-500/40 bg-slate-900/90 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h4 className="text-sm font-bold text-amber-200">
                  {loreDraftId ? 'Edit World & Lore Entry' : 'New World & Lore Entry'}
                </h4>
                <button
                  type="button"
                  onClick={() => setIsEditingLore(false)}
                  className="text-xs text-slate-400"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  value={loreTitle}
                  onChange={(e) => setLoreTitle(e.target.value)}
                  placeholder="Title (e.g., Slytherin House, Sacred Twenty-Eight)"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <select
                  value={loreCategory}
                  onChange={(e) => setLoreCategory(e.target.value as CodexWorldLoreCategory)}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                >
                  {CODEX_WORLD_LORE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                value={loreSummary}
                onChange={(e) => setLoreSummary(e.target.value)}
                placeholder="Canonical summary..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
              />
              <textarea
                rows={2}
                value={loreDetails}
                onChange={(e) => setLoreDetails(e.target.value)}
                placeholder="Additional details, rules, or cultural context..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
              />
              {codex.characters.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold text-slate-300 mb-1">
                    Linked Characters
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {codex.characters.map((c) => {
                      const active = loreRelatedCharIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            toggleIdInList(loreRelatedCharIds, setLoreRelatedCharIds, c.id)
                          }
                          className={`text-[11px] px-2 py-0.5 rounded border ${
                            active
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400'
                          }`}
                        >
                          {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <textarea
                  rows={2}
                  value={loreAttrs}
                  onChange={(e) => setLoreAttrs(e.target.value)}
                  placeholder={'Attributes (Key: Value per line)'}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 font-mono"
                />
                <input
                  value={loreTags}
                  onChange={(e) => setLoreTags(e.target.value)}
                  placeholder="Tags (comma-separated)"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 self-start"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingLore(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveLore}
                  className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                >
                  Save Entry
                </button>
              </div>
            </div>
          )}

          {filteredWorldLore.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center space-y-2">
              <Globe className="w-7 h-7 text-slate-500 mx-auto" />
              <p className="text-xs font-medium text-slate-300">No World & Lore entries yet</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[480px] overflow-y-auto pr-1">
              {filteredWorldLore.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/65 p-4 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-100">{item.title}</h4>
                      <span className="text-[10px] uppercase text-amber-300 font-semibold">
                        {item.category.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openLoreEditor(item)}
                        className="p-1 text-slate-400 hover:text-slate-100"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          persistCodex(deleteCodexWorldLore(codex, item.id), 'Removed World & Lore entry.')
                        }
                        className="p-1 text-slate-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{item.summary}</p>
                  {item.details && (
                    <p className="text-[11px] text-slate-400 leading-relaxed">{item.details}</p>
                  )}
                  {item.relatedCharacterIds.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {item.relatedCharacterIds.map((cid) => {
                        const c = charById.get(cid);
                        if (!c) return null;
                        return (
                          <button
                            key={cid}
                            type="button"
                            onClick={() => jumpToCharacterProfile(cid)}
                            className="text-[10px] px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-200 hover:bg-amber-500/20"
                          >
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          SECTION 4: TIMELINE & EVENTS
         ============================================================ */}
      {activeSection === 'timeline' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={timelineQuery}
                onChange={(e) => setTimelineQuery(e.target.value)}
                placeholder="Search canonical eras, dates, events..."
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200"
              />
            </div>
            <button
              type="button"
              onClick={() => openEventEditor()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Timeline Event
            </button>
          </div>

          {isEditingEvent && (
            <div className="rounded-xl border border-amber-500/40 bg-slate-900/90 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h4 className="text-sm font-bold text-amber-200">
                  {evtDraftId ? 'Edit Timeline Event' : 'New Canonical Timeline Event'}
                </h4>
                <button
                  type="button"
                  onClick={() => setIsEditingEvent(false)}
                  className="text-xs text-slate-400"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  value={evtTitle}
                  onChange={(e) => setEvtTitle(e.target.value)}
                  placeholder="Event Title *"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 sm:col-span-1"
                />
                <input
                  value={evtEraOrDate}
                  onChange={(e) => setEvtEraOrDate(e.target.value)}
                  placeholder="Era / Date (e.g., Sept 1, 1996)"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <input
                  value={evtOrder}
                  onChange={(e) => setEvtOrder(e.target.value)}
                  placeholder="Sort Order # (optional)"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
              </div>
              <textarea
                rows={2}
                value={evtSummary}
                onChange={(e) => setEvtSummary(e.target.value)}
                placeholder="What canonically happened..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  value={evtLocation}
                  onChange={(e) => setEvtLocation(e.target.value)}
                  placeholder="Location (optional)"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
                <input
                  value={evtConsequences}
                  onChange={(e) => setEvtConsequences(e.target.value)}
                  placeholder="Lasting canonical consequences..."
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
              </div>
              {codex.characters.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold text-slate-300 mb-1">
                    Participating Characters
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {codex.characters.map((c) => {
                      const active = evtParticipantIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            toggleIdInList(evtParticipantIds, setEvtParticipantIds, c.id)
                          }
                          className={`text-[11px] px-2 py-0.5 rounded border ${
                            active
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400'
                          }`}
                        >
                          {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingEvent(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEvent}
                  className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                >
                  Save Event
                </button>
              </div>
            </div>
          )}

          {filteredTimelineEvents.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center space-y-2">
              <Calendar className="w-7 h-7 text-slate-500 mx-auto" />
              <p className="text-xs font-medium text-slate-300">No canonical timeline events yet</p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-1">
              {filteredTimelineEvents.map((evt) => (
                <div
                  key={evt.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/65 p-4 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {evt.eraOrDate && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-200">
                          {evt.eraOrDate}
                        </span>
                      )}
                      <h4 className="text-xs font-bold text-slate-100">{evt.title}</h4>
                      {evt.locationName && (
                        <span className="text-[11px] text-slate-400">· {evt.locationName}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEventEditor(evt)}
                        className="p-1 text-slate-400 hover:text-slate-100"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          persistCodex(
                            deleteCodexTimelineEvent(codex, evt.id),
                            'Removed timeline event.'
                          )
                        }
                        className="p-1 text-slate-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{evt.summary}</p>
                  {evt.consequences && (
                    <p className="text-[11px] text-amber-200/80">
                      <span className="font-semibold">Consequences: </span>
                      {evt.consequences}
                    </p>
                  )}
                  {evt.participantCharacterIds.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {evt.participantCharacterIds.map((cid) => {
                        const c = charById.get(cid);
                        if (!c) return null;
                        return (
                          <button
                            key={cid}
                            type="button"
                            onClick={() => jumpToCharacterProfile(cid)}
                            className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 hover:bg-indigo-500/25"
                          >
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          SECTION 5: GENERAL CANON FACTS
         ============================================================ */}
      {activeSection === 'general_facts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={factQuery}
                onChange={(e) => setFactQuery(e.target.value)}
                placeholder="Search general canon facts and rules..."
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200"
              />
            </div>
            <select
              value={factScopeFilter}
              onChange={(e) => setFactScopeFilter(e.target.value as CodexGeneralFactScope | 'all')}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Scopes</option>
              {CODEX_GENERAL_FACT_SCOPES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => openFactEditor()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Canon Fact
            </button>
          </div>

          {isEditingFact && (
            <div className="rounded-xl border border-amber-500/40 bg-slate-900/90 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h4 className="text-sm font-bold text-amber-200">
                  {factDraftId ? 'Edit General Canon Fact' : 'New General Canon Fact'}
                </h4>
                <button
                  type="button"
                  onClick={() => setIsEditingFact(false)}
                  className="text-xs text-slate-400"
                >
                  Cancel
                </button>
              </div>
              <textarea
                rows={2}
                value={factStatement}
                onChange={(e) => setFactStatement(e.target.value)}
                placeholder="Authoritative canonical fact or book continuity rule..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={factScope}
                  onChange={(e) => setFactScope(e.target.value as CodexGeneralFactScope)}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                >
                  {CODEX_GENERAL_FACT_SCOPES.map((s) => (
                    <option key={s.value} value={s.value}>
                      Scope: {s.label}
                    </option>
                  ))}
                </select>
                <select
                  value={factPriority}
                  onChange={(e) =>
                    setFactPriority(e.target.value as 'authoritative' | 'standard')
                  }
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                >
                  <option value="authoritative">Priority: Authoritative</option>
                  <option value="standard">Priority: Standard</option>
                </select>
                <input
                  value={factSourceLabel}
                  onChange={(e) => setFactSourceLabel(e.target.value)}
                  placeholder="Source label (optional)"
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
              </div>
              {codex.characters.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold text-slate-300 mb-1">
                    Linked Characters (optional — scopes retrieval cleanly)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {codex.characters.map((c) => {
                      const active = factRelatedCharIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            toggleIdInList(factRelatedCharIds, setFactRelatedCharIds, c.id)
                          }
                          className={`text-[11px] px-2 py-0.5 rounded border ${
                            active
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400'
                          }`}
                        >
                          {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingFact(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveFact}
                  className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                >
                  Save Fact
                </button>
              </div>
            </div>
          )}

          {filteredGeneralFacts.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center space-y-2">
              <Tag className="w-7 h-7 text-slate-500 mx-auto" />
              <p className="text-xs font-medium text-slate-300">No structured General Canon Facts yet</p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {filteredGeneralFacts.map((fact) => (
                <div
                  key={fact.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/65 p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded border ${
                          fact.priority === 'authoritative'
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        {fact.priority}
                      </span>
                      <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                        {fact.scope}
                      </span>
                      {fact.sourceLabel && (
                        <span className="text-[10px] text-slate-500">{fact.sourceLabel}</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">{fact.statement}</p>
                    {fact.relatedCharacterIds.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {fact.relatedCharacterIds.map((cid) => {
                          const c = charById.get(cid);
                          if (!c) return null;
                          return (
                            <button
                              key={cid}
                              type="button"
                              onClick={() => jumpToCharacterProfile(cid)}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-200"
                            >
                              {c.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openFactEditor(fact)}
                      className="p-1 text-slate-400 hover:text-slate-100"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        persistCodex(deleteCodexGeneralFact(codex, fact.id), 'Removed Canon Fact.')
                      }
                      className="p-1 text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Legacy extractedContinuityRules visibility bridge */}
          {legacyContinuityRules.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-300">
                  Existing Book Continuity Rules ({legacyContinuityRules.length}) — Preserved
                </div>
                <button
                  type="button"
                  onClick={() => handleMigrateExistingData(false)}
                  className="text-[11px] text-amber-300 hover:text-amber-200 font-medium"
                >
                  Sync into Structured Facts
                </button>
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-400 max-h-28 overflow-y-auto">
                {legacyContinuityRules.map((rule, idx) => (
                  <li key={idx}>{rule}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
