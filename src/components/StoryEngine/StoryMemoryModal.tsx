import React, { useMemo, useState } from 'react';
import {
  AiProviderConfig,
  BookRecord,
  CharacterAsset,
  ImportedStoryRecord,
  MemoryAgreementStatus,
  MemoryConfidenceStatus,
  RelationshipDevelopmentType,
  StoryAgreementMemory,
  StoryEventCategory,
  StoryEventMemory,
  StoryFactCategory,
  StoryFactMemory,
  StoryMemoryState,
} from '../../types/vn';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  ensureStoryMemoryInitialized,
} from '../../services/storyMemoryService';
import {
  resolveAuthoritativeStoryTimeline,
  syncCompletedActivitiesIndex,
} from '../../services/storyContinuityEngine';
import {
  auditStoryHistoricalMemory,
  confirmMemoryRecordInState,
  getSourceMessagesForMemoryItem,
  HistoricalBackfillBatchProgress,
  restorePreBackfillBackup,
  runHistoricalMemoryBackfill,
} from '../../services/storyMemoryBackfillService';
import {
  Brain,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  Handshake,
  HeartHandshake,
  History,
  ListTodo,
  MapPin,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';

interface StoryMemoryModalProps {
  story: ImportedStoryRecord;
  activeBook?: BookRecord | null;
  characters?: CharacterAsset[];
  playerCharacterProfile?: any;
  aiConfig?: AiProviderConfig;
  isGenerating?: boolean;
  onUpdateStory: (updatedStory: ImportedStoryRecord) => void;
  onClose: () => void;
}

type MemoryTab = 'recovery' | 'agreements' | 'knowledge' | 'facts' | 'events' | 'relationships';

function getItemConfidence(item: {
  confidence?: MemoryConfidenceStatus;
  needsReview?: boolean;
  manualOverride?: boolean;
}): MemoryConfidenceStatus {
  if (item.manualOverride && !item.needsReview) return 'confirmed';
  if (item.confidence) return item.confidence;
  return item.needsReview ? 'needs_review' : 'confirmed';
}

const CONFIDENCE_BADGE_META: Record<
  MemoryConfidenceStatus,
  { label: string; className: string }
> = {
  confirmed: {
    label: 'Confirmed',
    className: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
  },
  inferred: {
    label: 'Inferred',
    className: 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300',
  },
  needs_review: {
    label: 'Needs Review',
    className: 'bg-amber-500/20 border-amber-500/50 text-amber-300',
  },
};

const AGREEMENT_STATUS_STYLES: Record<MemoryAgreementStatus, string> = {
  active: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  proposed: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  fulfilled: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  broken: 'bg-red-500/20 text-red-300 border-red-500/40',
  rejected: 'bg-slate-700/40 text-slate-400 border-slate-600/50',
};

export const StoryMemoryModal: React.FC<StoryMemoryModalProps> = ({
  story,
  activeBook,
  characters = [],
  playerCharacterProfile,
  aiConfig,
  isGenerating = false,
  onUpdateStory,
  onClose,
}) => {
  const resolverCtx = useMemo(
    () => ({
      characters,
      characterProfiles: story.extractedCharacterProfiles,
      detectedCharacters: story.detectedCharacters,
      playerCharacterProfile,
    }),
    [characters, story.extractedCharacterProfiles, story.detectedCharacters, playerCharacterProfile]
  );

  const initialMemory = useMemo(() => {
    return ensureStoryMemoryInitialized(story, resolverCtx, activeBook).memory;
  }, [story, resolverCtx, activeBook]);

  const [memory, setMemory] = useState<StoryMemoryState>(() =>
    JSON.parse(JSON.stringify(initialMemory))
  );
  const [activeTab, setActiveTab] = useState<MemoryTab>('agreements');
  const [agreementFilter, setAgreementFilter] = useState<'all' | MemoryAgreementStatus>('all');
  const [isSaving, setIsSaving] = useState(false);
  const [isBackfilling, setIsBackfilling] = useState(false);
  const [backfillProgress, setBackfillProgress] = useState<HistoricalBackfillBatchProgress | null>(null);
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<{
    section: 'fact' | 'event' | 'relationship';
    id: string;
    summary: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Add/Edit Agreement form state
  const [showAddAgreement, setShowAddAgreement] = useState(false);
  const [editingAgreementId, setEditingAgreementId] = useState<string | null>(null);
  const [agSummary, setAgSummary] = useState('');
  const [agParticipants, setAgParticipants] = useState('');
  const [agConditions, setAgConditions] = useState('');
  const [agObligations, setAgObligations] = useState('');
  const [agStatus, setAgStatus] = useState<MemoryAgreementStatus>('active');
  const [agReason, setAgReason] = useState('');

  // Add Fact form state
  const [showAddFact, setShowAddFact] = useState(false);
  const [factSummary, setFactSummary] = useState('');
  const [factCategory, setFactCategory] = useState<StoryFactCategory>('revealed_info');
  const [factKnownBy, setFactKnownBy] = useState('');
  const [factDoNotRequestion, setFactDoNotRequestion] = useState(true);

  // Add Event / Unresolved Task form state
  const [showAddEvent, setShowAddEvent] = useState(false);
  const [eventSummary, setEventSummary] = useState('');
  const [eventCategory, setEventCategory] = useState<StoryEventCategory>('unresolved_task');
  const [eventParticipants, setEventParticipants] = useState('');
  const [eventConsequences, setEventConsequences] = useState('');

  // Add Relationship form state
  const [showAddRelationship, setShowAddRelationship] = useState(false);
  const [relCharA, setRelCharA] = useState('');
  const [relCharB, setRelCharB] = useState('');
  const [relType, setRelType] = useState<RelationshipDevelopmentType>('trust');
  const [relSummary, setRelSummary] = useState('');
  const [relImpact, setRelImpact] = useState('');

  // Add Knowledge form state
  const [selectedCharKey, setSelectedCharKey] = useState<string>(
    Object.keys(memory.characterKnowledge || {})[0] || ''
  );
  const [newKnowledgeCharName, setNewKnowledgeCharName] = useState('');
  const [newKnowledgeText, setNewKnowledgeText] = useState('');
  const [newKnowledgeKind, setNewKnowledgeKind] = useState<'known' | 'unaware' | 'obligation'>('known');

  const audit = useMemo(
    () => auditStoryHistoricalMemory({ ...story, storyMemory: memory }, resolverCtx),
    [story, memory, resolverCtx]
  );

  const needsReviewCount = useMemo(() => {
    const a = (memory.agreements || []).filter((x) => x.needsReview).length;
    const f = (memory.facts || []).filter((x) => x.needsReview).length;
    const e = (memory.events || []).filter((x) => x.needsReview).length;
    const r = (memory.relationships || []).filter((x) => x.needsReview).length;
    return a + f + e + r;
  }, [memory]);

  const activeAgreementsCount = (memory.agreements || []).filter(
    (a) => a.status === 'active' || a.status === 'proposed'
  ).length;
  const unresolvedTasksCount = (memory.events || []).filter((e) => !e.resolved).length;

  const persistMemoryState = async (nextMem: StoryMemoryState, notice: string) => {
    if (isGenerating) {
      setErrorMessage('Wait for the current AI generation to finish before editing memory.');
      return;
    }
    setIsSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const latestStory = (await assetRepository.getImportedStory(story.id)) || story;
      const stamped: StoryMemoryState = {
        ...nextMem,
        version: 1,
        updatedAt: Date.now(),
      };
      const updatedStory: ImportedStoryRecord = {
        ...latestStory,
        storyMemory: stamped,
        updatedAt: Date.now(),
      };
      await assetRepository.saveImportedStory(updatedStory);
      setMemory(stamped);
      onUpdateStory(updatedStory);
      setStatusMessage(notice);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to save story memory changes.');
    } finally {
      setIsSaving(false);
    }
  };

  const resetAgreementForm = () => {
    setShowAddAgreement(false);
    setEditingAgreementId(null);
    setAgSummary('');
    setAgParticipants('');
    setAgConditions('');
    setAgObligations('');
    setAgStatus('active');
    setAgReason('');
  };

  const handleSaveAgreementForm = async () => {
    if (!agSummary.trim()) return;
    const ts = Date.now();
    const participants = agParticipants
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const conditions = agConditions
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const obligations = agObligations
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);

    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    if (editingAgreementId) {
      const target = next.agreements.find((a) => a.id === editingAgreementId);
      if (target) {
        const statusChanged = target.status !== agStatus;
        target.summary = agSummary.trim();
        target.participants = participants.length > 0 ? participants : target.participants;
        target.conditions = conditions;
        target.obligations = obligations;
        target.status = agStatus;
        target.needsReview = false;
        target.manualOverride = true;
        target.updatedAt = ts;
        if (statusChanged || agReason.trim()) {
          target.statusHistory.push({
            status: agStatus,
            reason: agReason.trim() || 'Manually updated in Story Memory Inspector',
            timestamp: ts,
          });
        }
      }
      resetAgreementForm();
      await persistMemoryState(next, 'Agreement updated and locked against automatic overwrite.');
    } else {
      const newAgreement: StoryAgreementMemory = {
        id: `agr_manual_${ts}_${Math.random().toString(36).slice(2, 6)}`,
        participants: participants.length > 0 ? participants : ['Player'],
        summary: agSummary.trim(),
        conditions,
        obligations,
        status: agStatus,
        statusHistory: [
          {
            status: agStatus,
            reason: agReason.trim() || 'Manually added',
            timestamp: ts,
          },
        ],
        sourceTurnIds: ['manual_entry'],
        sourceMessageIds: [],
        needsReview: false,
        manualOverride: true,
        createdAt: ts,
        updatedAt: ts,
      };
      next.agreements.unshift(newAgreement);
      resetAgreementForm();
      await persistMemoryState(next, 'Manual agreement added to Story Memory.');
    }
  };

  const handleChangeAgreementStatus = async (
    agId: string,
    newStatus: MemoryAgreementStatus
  ) => {
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    const target = next.agreements.find((a) => a.id === agId);
    if (!target) return;
    const ts = Date.now();
    target.status = newStatus;
    target.needsReview = false;
    target.manualOverride = true;
    target.updatedAt = ts;
    target.statusHistory.push({
      status: newStatus,
      reason: `Marked ${newStatus} manually`,
      timestamp: ts,
    });
    await persistMemoryState(next, `Agreement marked "${newStatus}" (original history preserved).`);
  };

  const handleDeleteAgreement = async (agId: string) => {
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    next.agreements = next.agreements.filter((a) => a.id !== agId);
    await persistMemoryState(next, 'Removed agreement from Story Memory.');
  };

  const handleApproveAllNeedsReview = async () => {
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    next.agreements.forEach((a) => {
      if (a.needsReview) {
        a.confidence = 'confirmed';
        a.needsReview = false;
        a.manualOverride = true;
      }
    });
    next.facts.forEach((f) => {
      if (f.needsReview) {
        f.confidence = 'confirmed';
        f.needsReview = false;
        f.manualOverride = true;
      }
    });
    next.events.forEach((e) => {
      if (e.needsReview) {
        e.confidence = 'confirmed';
        e.needsReview = false;
        e.manualOverride = true;
      }
    });
    next.relationships.forEach((r) => {
      if (r.needsReview) {
        r.confidence = 'confirmed';
        r.needsReview = false;
        r.manualOverride = true;
      }
    });
    await persistMemoryState(next, 'Approved all flagged legacy memory items.');
  };

  const handleConfirmSingleItem = async (
    section: 'agreement' | 'fact' | 'event' | 'relationship',
    id: string
  ) => {
    const next = confirmMemoryRecordInState(memory, section, id);
    await persistMemoryState(next, 'Confirmed and locked memory item.');
  };

  const handleSaveInlineEdit = async () => {
    if (!editingRecord || !editingRecord.summary.trim()) return;
    const next = confirmMemoryRecordInState(
      memory,
      editingRecord.section,
      editingRecord.id,
      editingRecord.summary
    );
    setEditingRecord(null);
    await persistMemoryState(next, 'Updated memory description and locked as confirmed.');
  };

  const handleRunHistoricalBackfill = async (options: {
    mode: 'conservative' | 'ai_assisted';
    maxBatches?: number;
    forceRescan?: boolean;
  }) => {
    if (isGenerating || isBackfilling) return;
    setIsBackfilling(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setBackfillProgress(null);

    try {
      const latestStory = (await assetRepository.getImportedStory(story.id)) || story;
      const workingInput: ImportedStoryRecord = {
        ...latestStory,
        storyMemory: JSON.parse(JSON.stringify(memory)),
      };
      const result = await runHistoricalMemoryBackfill({
        story: workingInput,
        activeBook,
        ctx: resolverCtx,
        mode: options.mode,
        batchSize: 8,
        maxBatches: options.maxBatches,
        forceRescan: options.forceRescan,
        aiConfig,
        repository: assetRepository,
        onBatchProgress: (p) => setBackfillProgress(p),
      });
      if (result.updatedStory.storyMemory) {
        setMemory(result.updatedStory.storyMemory);
      }
      onUpdateStory(result.updatedStory);
      const summaryText = `Backfill processed ${result.turnsProcessedInRun} turn(s) across ${result.batchesProcessed} batch(es); applied ${result.updatesAppliedInRun} memory update(s).${
        result.fallbackNotice ? ` (${result.fallbackNotice})` : ''
      }`;
      setStatusMessage(summaryText);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Historical backfill encountered an error.');
    } finally {
      setIsBackfilling(false);
    }
  };

  const handleRollbackMigration = async () => {
    if (isGenerating || isBackfilling) return;
    const latestStory = (await assetRepository.getImportedStory(story.id)) || story;
    const working: ImportedStoryRecord = { ...latestStory, storyMemory: memory };
    const { restoredStory, restored } = restorePreBackfillBackup(working);
    if (!restored || !restoredStory.storyMemory) {
      setErrorMessage('No pre-backfill memory snapshot is available to restore.');
      return;
    }
    await persistMemoryState(
      restoredStory.storyMemory,
      'Restored Story Memory from pre-backfill snapshot (conversation history untouched).'
    );
  };

  const renderConfidenceAndProvenanceBadges = (item: {
    confidence?: MemoryConfidenceStatus;
    needsReview?: boolean;
    manualOverride?: boolean;
    extractedFromLegacy?: boolean;
    chronologicalOrder?: number;
  }) => {
    const conf = getItemConfidence(item);
    const meta = CONFIDENCE_BADGE_META[conf];
    return (
      <>
        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${meta.className}`}>
          {meta.label}
        </span>
        {item.extractedFromLegacy && (
          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[10px]">
            Historical
          </span>
        )}
        {typeof item.chronologicalOrder === 'number' && item.chronologicalOrder > 0 && (
          <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-400 text-[10px] font-mono">
            Turn #{item.chronologicalOrder}
          </span>
        )}
        {item.manualOverride && (
          <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 text-[10px]">
            Manual Lock
          </span>
        )}
      </>
    );
  };

  const renderSourceInspectionPanel = (
    itemId: string,
    sourceMessageIds?: string[],
    sourceTurnIds?: string[],
    evidenceQuote?: string
  ) => {
    if (expandedSourceId !== itemId) return null;
    const matchedMessages = getSourceMessagesForMemoryItem(
      story,
      sourceMessageIds,
      sourceTurnIds
    );
    return (
      <div className="mt-2 p-2.5 rounded-lg bg-slate-900/90 border border-slate-700/80 space-y-1.5 text-[11px]">
        <div className="flex items-center justify-between text-slate-400">
          <span className="font-semibold text-cyan-300 flex items-center gap-1">
            <History className="w-3 h-3" />
            Original Source Turn Reference
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            {(sourceTurnIds || []).join(', ') || 'No turn ID'}
          </span>
        </div>
        {evidenceQuote && (
          <p className="italic text-amber-200/90 bg-slate-950/70 px-2 py-1 rounded border border-slate-800">
            Evidence: “{evidenceQuote}”
          </p>
        )}
        {matchedMessages.length === 0 ? (
          <p className="text-slate-400">
            No matching message IDs found in current transcript (likely manually entered or profile-seeded).
          </p>
        ) : (
          <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
            {matchedMessages.map((m) => (
              <div
                key={m.id}
                className="p-1.5 rounded bg-slate-950 border border-slate-800/80 text-slate-300 space-y-0.5"
              >
                <span className="font-semibold text-[10px] text-indigo-300 uppercase">
                  {m.role === 'user' ? 'Player Action' : m.speaker || 'Narrator'}
                </span>
                {m.narrative && <p className="text-slate-400">{m.narrative}</p>}
                {m.content && <p className="text-slate-200">{m.content}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const handleSaveFact = async () => {
    if (!factSummary.trim()) return;
    const ts = Date.now();
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    const knownBy = factKnownBy
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const newFact: StoryFactMemory = {
      id: `fact_manual_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      category: factCategory,
      summary: factSummary.trim(),
      subjects: [],
      knownBy,
      doNotRequestion: factDoNotRequestion,
      sourceTurnIds: ['manual_entry'],
      sourceMessageIds: [],
      needsReview: false,
      manualOverride: true,
      createdAt: ts,
      updatedAt: ts,
    };
    next.facts.unshift(newFact);
    setShowAddFact(false);
    setFactSummary('');
    setFactKnownBy('');
    await persistMemoryState(next, 'Fact added to Story Memory.');
  };

  const handleSaveEvent = async () => {
    if (!eventSummary.trim()) return;
    const ts = Date.now();
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    const participants = eventParticipants
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const consequences = eventConsequences
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const timeline = resolveAuthoritativeStoryTimeline({
      book: activeBook,
      story,
      storyMemory: next,
    });
    const isChronoActivity =
      eventCategory === 'class_attendance' || eventCategory === 'milestone';
    const subjSlug = isChronoActivity
      ? eventSummary
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 32)
      : '';
    const newEv: StoryEventMemory = {
      id: `evt_manual_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      category: eventCategory,
      ...(isChronoActivity
        ? {
            chronologicalEventType: eventCategory,
            activityKey: `${eventCategory === 'class_attendance' ? 'class' : 'milestone'}_${subjSlug || ts}`,
            subjectName: eventSummary.trim().slice(0, 60),
            occurrenceNumber: 1,
          }
        : {}),
      ...(timeline.currentStoryDate ? { inBookDate: timeline.currentStoryDate } : {}),
      ...(timeline.currentTimeOfDay ? { inBookTimeOfDay: timeline.currentTimeOfDay } : {}),
      ...(timeline.schoolDayLabel ? { schoolDayLabel: timeline.schoolDayLabel } : {}),
      ...(next.currentLocation ? { location: next.currentLocation } : {}),
      summary: eventSummary.trim(),
      ...(consequences.length > 0 ? { consequences } : {}),
      participants,
      witnessedBy: participants,
      resolved: isChronoActivity,
      sourceTurnIds: ['manual_entry'],
      sourceMessageIds: [],
      needsReview: false,
      manualOverride: true,
      createdAt: ts,
      updatedAt: ts,
    };
    next.events.unshift(newEv);
    syncCompletedActivitiesIndex(next);
    setShowAddEvent(false);
    setEventSummary('');
    setEventParticipants('');
    setEventConsequences('');
    await persistMemoryState(next, 'Event / unresolved task added.');
  };

  const handleToggleEventResolved = async (evId: string) => {
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    const ev = next.events.find((e) => e.id === evId);
    if (!ev) return;
    ev.resolved = !ev.resolved;
    ev.needsReview = false;
    ev.manualOverride = true;
    ev.updatedAt = Date.now();
    await persistMemoryState(
      next,
      ev.resolved ? 'Marked event/task resolved.' : 'Reopened event/task as unresolved.'
    );
  };

  const handleDeleteEvent = async (evId: string) => {
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    next.events = next.events.filter((e) => e.id !== evId);
    await persistMemoryState(next, 'Removed event from Story Memory.');
  };

  const handleDeleteFact = async (factId: string) => {
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    next.facts = next.facts.filter((f) => f.id !== factId);
    await persistMemoryState(next, 'Removed fact from Story Memory.');
  };

  const handleSaveRelationship = async () => {
    if (!relCharA.trim() || !relCharB.trim() || !relSummary.trim()) return;
    const ts = Date.now();
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    next.relationships.unshift({
      id: `rel_manual_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      participants: [relCharA.trim(), relCharB.trim()],
      type: relType,
      summary: relSummary.trim(),
      ...(relImpact.trim() ? { impact: relImpact.trim() } : {}),
      sourceTurnIds: ['manual_entry'],
      sourceMessageIds: [],
      needsReview: false,
      manualOverride: true,
      createdAt: ts,
      updatedAt: ts,
    });
    setShowAddRelationship(false);
    setRelCharA('');
    setRelCharB('');
    setRelSummary('');
    setRelImpact('');
    await persistMemoryState(next, 'Relationship development recorded.');
  };

  const handleAddCharacterKnowledgeEntry = async () => {
    const targetKey =
      selectedCharKey ||
      newKnowledgeCharName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const displayName =
      memory.characterKnowledge?.[targetKey]?.characterName || newKnowledgeCharName.trim();
    if (!targetKey || !displayName || !newKnowledgeText.trim()) return;

    const ts = Date.now();
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    if (!next.characterKnowledge) next.characterKnowledge = {};
    const existing = next.characterKnowledge[targetKey] || {
      characterKey: targetKey,
      characterName: displayName,
      knownFacts: [],
      beliefs: [],
      unawareOf: [],
      obligations: [],
      updatedAt: ts,
    };

    if (newKnowledgeKind === 'known') {
      existing.knownFacts.push({
        id: `ck_man_${ts}`,
        summary: newKnowledgeText.trim(),
        acquisition: 'told',
        manualOverride: true,
        timestamp: ts,
      });
    } else if (newKnowledgeKind === 'unaware') {
      existing.unawareOf.push(newKnowledgeText.trim());
    } else {
      existing.obligations.push(newKnowledgeText.trim());
    }
    existing.updatedAt = ts;
    next.characterKnowledge[targetKey] = existing;

    setSelectedCharKey(targetKey);
    setNewKnowledgeCharName('');
    setNewKnowledgeText('');
    await persistMemoryState(next, `Updated knowledge ledger for ${existing.characterName}.`);
  };

  const handleRemoveKnowledgeItem = async (
    charKey: string,
    kind: 'known' | 'unaware' | 'obligation',
    indexOrId: string | number
  ) => {
    const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
    const ck = next.characterKnowledge?.[charKey];
    if (!ck) return;
    if (kind === 'known') {
      ck.knownFacts = ck.knownFacts.filter((f) => f.id !== indexOrId);
    } else if (kind === 'unaware') {
      ck.unawareOf = ck.unawareOf.filter((_, idx) => idx !== indexOrId);
    } else {
      ck.obligations = ck.obligations.filter((_, idx) => idx !== indexOrId);
    }
    ck.updatedAt = Date.now();
    await persistMemoryState(next, `Updated knowledge entry for ${ck.characterName}.`);
  };

  const filteredAgreements = (memory.agreements || []).filter((a) =>
    agreementFilter === 'all' ? true : a.status === agreementFilter
  );
  const charKnowledgeEntries = Object.values(memory.characterKnowledge || {});

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="story-memory-modal-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-4xl w-full p-5 sm:p-6 shadow-2xl flex flex-col max-h-[90vh] space-y-4 animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-3.5 gap-3">
          <div>
            <h3
              id="story-memory-modal-title"
              className="text-lg font-serif font-bold text-amber-300 flex items-center gap-2"
            >
              <Brain className="w-5 h-5 text-amber-400" />
              <span>Story Memory &amp; Continuity State</span>
              {activeBook && (
                <span className="text-xs font-sans font-normal text-slate-400">
                  · {activeBook.title}
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{activeAgreementsCount} open deals/promises</span>
              <span>· {(memory.facts || []).length} established facts</span>
              <span>· {unresolvedTasksCount} unresolved tasks</span>
              <span>· {charKnowledgeEntries.length} character knowledge scopes</span>
              <span className="text-slate-500 flex items-center gap-1">
                <Clock className="w-3 h-3" />
                Updated {new Date(memory.updatedAt || Date.now()).toLocaleTimeString()}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Story Memory Modal"
            className="text-slate-400 hover:text-slate-200 p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Review Banner if legacy items are flagged */}
        {needsReviewCount > 0 && (
          <div className="p-3 rounded-xl bg-amber-950/60 border border-amber-700/60 text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>{needsReviewCount} item(s)</strong> were conservatively initialized from earlier history and marked{' '}
                <code className="px-1 py-0.5 rounded bg-slate-900 text-amber-300">Needs Review</code>. Confirm accurate items or remove false positives.
              </span>
            </div>
            <button
              type="button"
              onClick={handleApproveAllNeedsReview}
              disabled={isSaving || isGenerating}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shrink-0 cursor-pointer"
            >
              Confirm All Flagged
            </button>
          </div>
        )}

        {statusMessage && (
          <div className="p-2.5 rounded-xl bg-emerald-950/60 border border-emerald-700/60 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div className="p-2.5 rounded-xl bg-red-950/70 border border-red-800 text-xs text-red-200">
            {errorMessage}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-slate-800 pb-2 text-xs font-medium">
          <button
            type="button"
            onClick={() => setActiveTab('agreements')}
            className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === 'agreements'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            <Handshake className="w-3.5 h-3.5" />
            Agreements &amp; Promises ({(memory.agreements || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('knowledge')}
            className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === 'knowledge'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Character Knowledge ({charKnowledgeEntries.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('facts')}
            className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === 'facts'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            Facts &amp; Secrets ({(memory.facts || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('events')}
            className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === 'events'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            <ListTodo className="w-3.5 h-3.5" />
            Events &amp; Tasks ({(memory.events || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('relationships')}
            className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === 'relationships'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            <HeartHandshake className="w-3.5 h-3.5" />
            Relationships ({(memory.relationships || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('recovery')}
            className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === 'recovery'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : audit.unprocessedTurnCount > 0
                ? 'bg-amber-500/10 text-amber-300 border border-amber-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Historical Recovery
            {audit.unprocessedTurnCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold">
                {audit.unprocessedTurnCount}
              </span>
            )}
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto space-y-3 pr-1 text-xs">
          {/* TAB 0: Historical Recovery & Audit */}
          {activeTab === 'recovery' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-cyan-300 text-sm flex items-center gap-1.5">
                      <History className="w-4 h-4" />
                      Historical Story Memory Audit &amp; Non-Destructive Backfill
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Recovers past meetings, shared experiences, secrets, agreements, relationships, and location history from existing conversation turns without modifying dialogue, scenes, or Story/Game Bibles.
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                      audit.backfillStatus === 'completed'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : audit.backfillStatus === 'in_progress'
                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                        : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    {audit.backfillStatus.replace('_', ' ')}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-base font-bold text-slate-100">{audit.totalTurnGroups}</div>
                    <div className="text-[10px] text-slate-400">Total Conversation Turns</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-base font-bold text-emerald-300">
                      {audit.processedMessageCount}/{audit.totalEligibleMessages}
                    </div>
                    <div className="text-[10px] text-slate-400">Processed Messages</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-base font-bold text-cyan-300">{audit.confirmedCount}</div>
                    <div className="text-[10px] text-slate-400">Confirmed Memories</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <div className="text-base font-bold text-amber-300">{audit.needsReviewCount}</div>
                    <div className="text-[10px] text-slate-400">Needs Review</div>
                  </div>
                </div>

                {backfillProgress && (
                  <div className="p-2.5 rounded-lg bg-cyan-950/40 border border-cyan-800/50 text-cyan-200 flex items-center justify-between">
                    <span>
                      Batch #{backfillProgress.batchNumber}: {backfillProgress.processedTurnCount}/
                      {backfillProgress.totalTurnGroups} turns scanned ({backfillProgress.newlyAddedCount} updates)
                    </span>
                    <span className="font-mono text-[10px] uppercase">{backfillProgress.status}</span>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleRunHistoricalBackfill({ mode: 'conservative' })}
                    disabled={isGenerating || isBackfilling || audit.unprocessedTurnCount === 0}
                    className="px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Scan Remaining (Conservative)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleRunHistoricalBackfill({
                        mode: 'ai_assisted',
                        forceRescan: audit.unprocessedTurnCount === 0,
                      })
                    }
                    disabled={isGenerating || isBackfilling || audit.totalTurnGroups === 0}
                    className="px-3 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer"
                    title="Processes conversation in chronological batches using the active AI provider without fabricating unstated facts"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {audit.unprocessedTurnCount === 0
                      ? 'Deep AI Backfill (Re-Scan Safely)'
                      : 'Deep AI Backfill (Batched)'}
                  </button>
                  {audit.unprocessedTurnCount > 0 && (
                    <button
                      type="button"
                      onClick={() => handleRunHistoricalBackfill({ mode: 'conservative', maxBatches: 1 })}
                      disabled={isGenerating || isBackfilling}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-medium cursor-pointer"
                    >
                      Run 1 Batch (8 Turns)
                    </button>
                  )}
                  {audit.hasPreBackfillBackup && (
                    <button
                      type="button"
                      onClick={handleRollbackMigration}
                      disabled={isGenerating || isBackfilling}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-red-950/70 border border-slate-700 hover:border-red-800 text-slate-300 hover:text-red-200 flex items-center gap-1.5 cursor-pointer ml-auto"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore Pre-Backfill Snapshot
                    </button>
                  )}
                </div>
              </div>

              {/* Chronological Location Timeline */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <h4 className="font-bold text-slate-200 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-amber-400" />
                  Recorded Physical Location History ({(memory.locationHistory || []).length})
                </h4>
                {(memory.locationHistory || []).length === 0 ? (
                  <p className="text-slate-400">
                    Current location: <span className="text-slate-200">{memory.currentLocation || 'Unspecified'}</span>. No explicit physical location transitions logged yet.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {(memory.locationHistory || []).map((lt, idx) => (
                      <div
                        key={`${lt.turnId}_${idx}`}
                        className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
                      >
                        <span className="text-slate-200">
                          {lt.previousLocation ? `${lt.previousLocation} → ` : ''}
                          <strong className="text-amber-300">{lt.location}</strong>
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">{lt.turnId}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {/* TAB 1: Agreements & Promises */}
          {activeTab === 'agreements' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1">
                  {(['all', 'active', 'proposed', 'fulfilled', 'broken', 'rejected'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setAgreementFilter(f)}
                      className={`px-2.5 py-1 rounded-lg capitalize border text-[11px] cursor-pointer ${
                        agreementFilter === f
                          ? 'bg-slate-800 border-amber-500/60 text-amber-300 font-semibold'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    resetAgreementForm();
                    setShowAddAgreement(!showAddAgreement);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Agreement / Obligation
                </button>
              </div>

              {showAddAgreement && (
                <div className="p-3.5 rounded-xl bg-slate-950 border border-amber-500/40 space-y-2.5">
                  <div className="font-semibold text-amber-300">
                    {editingAgreementId ? 'Edit Agreement' : 'New Agreement / Promise'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={agParticipants}
                      onChange={(e) => setAgParticipants(e.target.value)}
                      placeholder="Participants (comma-separated, e.g. Fiona, Blaise Zabini)"
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    />
                    <select
                      value={agStatus}
                      onChange={(e) => setAgStatus(e.target.value as MemoryAgreementStatus)}
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    >
                      <option value="active">Active (Explicitly Accepted)</option>
                      <option value="proposed">Proposed (Pending Acceptance)</option>
                      <option value="fulfilled">Fulfilled</option>
                      <option value="broken">Broken</option>
                      <option value="rejected">Rejected</option>
                    </select>
                  </div>
                  <textarea
                    rows={2}
                    value={agSummary}
                    onChange={(e) => setAgSummary(e.target.value)}
                    placeholder="Agreement / deal summary..."
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={agConditions}
                      onChange={(e) => setAgConditions(e.target.value)}
                      placeholder="Conditions (semicolon-separated)"
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    />
                    <input
                      type="text"
                      value={agObligations}
                      onChange={(e) => setAgObligations(e.target.value)}
                      placeholder="Outstanding obligations (semicolon-separated)"
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={resetAgreementForm}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveAgreementForm}
                      disabled={isSaving || !agSummary.trim()}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
                    >
                      Save Agreement
                    </button>
                  </div>
                </div>
              )}

              {filteredAgreements.length === 0 ? (
                <div className="p-6 text-center text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl">
                  No agreements or promises recorded yet under this filter.
                </div>
              ) : (
                filteredAgreements.map((ag) => (
                  <div
                    key={ag.id}
                    className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                              AGREEMENT_STATUS_STYLES[ag.status]
                            }`}
                          >
                            {ag.status}
                          </span>
                          <span className="font-semibold text-slate-200">
                            {ag.participants.join(' ↔ ')}
                          </span>
                          {renderConfidenceAndProvenanceBadges(ag)}
                        </div>
                        <p className="text-slate-100 leading-relaxed">{ag.summary}</p>
                        {ag.obligations.length > 0 && (
                          <p className="text-[11px] text-amber-300/90">
                            <strong>Obligations:</strong> {ag.obligations.join(' · ')}
                          </p>
                        )}
                        {ag.conditions.length > 0 && (
                          <p className="text-[11px] text-slate-400">
                            <strong>Conditions:</strong> {ag.conditions.join(' · ')}
                          </p>
                        )}
                        {ag.statusHistory.length > 0 && (
                          <div className="text-[10px] text-slate-500 font-mono">
                            History:{' '}
                            {ag.statusHistory
                              .map((h) => `${h.status}${h.reason ? ` (${h.reason})` : ''}`)
                              .join(' → ')}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSourceId(expandedSourceId === ag.id ? null : ag.id)
                          }
                          className={`p-1.5 rounded cursor-pointer ${
                            expandedSourceId === ag.id
                              ? 'bg-cyan-500/20 text-cyan-300'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                          }`}
                          title="Inspect original conversation turn"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {getItemConfidence(ag) !== 'confirmed' && (
                          <button
                            type="button"
                            onClick={() => handleConfirmSingleItem('agreement', ag.id)}
                            disabled={isSaving || isGenerating}
                            className="p-1.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 cursor-pointer"
                            title="Confirm as verified memory"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <select
                          aria-label={`Change status for ${ag.summary}`}
                          value={ag.status}
                          onChange={(e) =>
                            handleChangeAgreementStatus(
                              ag.id,
                              e.target.value as MemoryAgreementStatus
                            )
                          }
                          disabled={isSaving || isGenerating}
                          className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
                        >
                          <option value="proposed">proposed</option>
                          <option value="active">active</option>
                          <option value="fulfilled">fulfilled</option>
                          <option value="broken">broken</option>
                          <option value="rejected">rejected</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAgreementId(ag.id);
                            setAgParticipants(ag.participants.join(', '));
                            setAgSummary(ag.summary);
                            setAgConditions(ag.conditions.join('; '));
                            setAgObligations(ag.obligations.join('; '));
                            setAgStatus(ag.status);
                            setShowAddAgreement(true);
                          }}
                          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          title="Edit agreement"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteAgreement(ag.id)}
                          disabled={isSaving || isGenerating}
                          className="p-1.5 rounded bg-slate-800 hover:bg-red-950 text-red-400 cursor-pointer"
                          title="Remove agreement"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {renderSourceInspectionPanel(
                      ag.id,
                      ag.sourceMessageIds,
                      ag.sourceTurnIds,
                      ag.evidenceQuote
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 2: Character Knowledge */}
          {activeTab === 'knowledge' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <div className="font-semibold text-amber-300">Add / Correct Character Knowledge</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={selectedCharKey}
                    onChange={(e) => setSelectedCharKey(e.target.value)}
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                  >
                    <option value="">-- New / Custom Character --</option>
                    {charKnowledgeEntries.map((ck) => (
                      <option key={ck.characterKey} value={ck.characterKey}>
                        {ck.characterName}
                      </option>
                    ))}
                  </select>
                  {!selectedCharKey && (
                    <input
                      type="text"
                      value={newKnowledgeCharName}
                      onChange={(e) => setNewKnowledgeCharName(e.target.value)}
                      placeholder="Character name (e.g. Blaise Zabini)"
                      className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    />
                  )}
                  <select
                    value={newKnowledgeKind}
                    onChange={(e) => setNewKnowledgeKind(e.target.value as any)}
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                  >
                    <option value="known">Knows / Told</option>
                    <option value="obligation">Obligation / Debt</option>
                    <option value="unaware">Explicitly Unaware Of (Boundary)</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newKnowledgeText}
                    onChange={(e) => setNewKnowledgeText(e.target.value)}
                    placeholder="Fact, secret, obligation, or boundary..."
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleAddCharacterKnowledgeEntry}
                    disabled={isSaving || isGenerating || !newKnowledgeText.trim()}
                    className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer shrink-0"
                  >
                    Add
                  </button>
                </div>
              </div>

              {charKnowledgeEntries.length === 0 ? (
                <div className="p-6 text-center text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl">
                  No character-specific knowledge recorded yet.
                </div>
              ) : (
                charKnowledgeEntries.map((ck) => (
                  <div
                    key={ck.characterKey}
                    className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-indigo-300 text-sm">{ck.characterName}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {ck.knownFacts.length} known · {ck.obligations.length} obligations · {ck.unawareOf.length} excluded
                      </span>
                    </div>

                    {ck.obligations.length > 0 && (
                      <div className="space-y-1">
                        <span className="text-[10px] uppercase tracking-wider text-amber-400 font-semibold block">
                          Obligations &amp; Commitments
                        </span>
                        {ck.obligations.map((ob, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-amber-950/30 border border-amber-800/40 text-amber-200"
                          >
                            <span>{ob}</span>
                            <button
                              type="button"
                              onClick={() =>
                                handleRemoveKnowledgeItem(ck.characterKey, 'obligation', idx)
                              }
                              className="text-slate-500 hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {ck.knownFacts.length > 0 && (
                      <div className="space-y-1">
                        <span className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold block">
                          Known Facts &amp; Witnessed Events
                        </span>
                        {ck.knownFacts.map((kf) => (
                          <div
                            key={kf.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-slate-900 border border-slate-800 text-slate-200"
                          >
                            <span>
                              <span className="text-[10px] font-mono text-emerald-400 mr-1.5">
                                [{kf.acquisition}]
                              </span>
                              {kf.summary}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleRemoveKnowledgeItem(ck.characterKey, 'known', kf.id)
                              }
                              className="text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {ck.unawareOf.length > 0 && (
                      <div className="space-y-1">
                        <span className="text-[10px] uppercase tracking-wider text-rose-400 font-semibold flex items-center gap-1">
                          <EyeOff className="w-3 h-3" />
                          Explicitly Unaware Of (Protected Knowledge Boundary)
                        </span>
                        {ck.unawareOf.map((u, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-rose-950/25 border border-rose-900/40 text-rose-200"
                          >
                            <span>{u}</span>
                            <button
                              type="button"
                              onClick={() =>
                                handleRemoveKnowledgeItem(ck.characterKey, 'unaware', idx)
                              }
                              className="text-slate-500 hover:text-emerald-300 cursor-pointer shrink-0"
                              title="Remove unawareness boundary"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 3: Important Facts & Secrets */}
          {activeTab === 'facts' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowAddFact(!showAddFact)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Established Fact / Secret
                </button>
              </div>

              {showAddFact && (
                <div className="p-3.5 rounded-xl bg-slate-950 border border-amber-500/40 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={factCategory}
                      onChange={(e) => setFactCategory(e.target.value as StoryFactCategory)}
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    >
                      <option value="revealed_info">Revealed Information</option>
                      <option value="settled_fact">Settled Fact (Do Not Re-ask)</option>
                      <option value="secret">Secret (Restricted Knowledge)</option>
                      <option value="discovery">Discovery</option>
                      <option value="decision">Key Decision</option>
                    </select>
                    <input
                      type="text"
                      value={factKnownBy}
                      onChange={(e) => setFactKnownBy(e.target.value)}
                      placeholder="Known by (comma-separated names)"
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={factSummary}
                    onChange={(e) => setFactSummary(e.target.value)}
                    placeholder="Fact summary..."
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                  />
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={factDoNotRequestion}
                      onChange={(e) => setFactDoNotRequestion(e.target.checked)}
                    />
                    <span>Settled — instruct AI never to re-ask or forget this fact</span>
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddFact(false)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveFact}
                      disabled={isSaving || !factSummary.trim()}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
                    >
                      Save Fact
                    </button>
                  </div>
                </div>
              )}

              {(memory.facts || []).length === 0 ? (
                <div className="p-6 text-center text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl">
                  No established facts or secrets stored yet.
                </div>
              ) : (
                (memory.facts || []).map((f) => (
                  <div
                    key={f.id}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300 text-[10px] font-mono uppercase">
                            {f.category}
                          </span>
                          {f.doNotRequestion && (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px]">
                              Settled
                            </span>
                          )}
                          {renderConfidenceAndProvenanceBadges(f)}
                        </div>
                        {editingRecord?.section === 'fact' && editingRecord.id === f.id ? (
                          <div className="space-y-1.5 pt-1">
                            <textarea
                              rows={2}
                              value={editingRecord.summary}
                              onChange={(e) =>
                                setEditingRecord({ ...editingRecord, summary: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 rounded bg-slate-900 border border-amber-500/50 text-slate-100"
                            />
                            <div className="flex gap-1.5 justify-end">
                              <button
                                type="button"
                                onClick={() => setEditingRecord(null)}
                                className="px-2 py-1 rounded bg-slate-800 text-slate-300 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={handleSaveInlineEdit}
                                className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-bold cursor-pointer"
                              >
                                Save &amp; Confirm
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-slate-100">{f.summary}</p>
                        )}
                        <p className="text-[11px] text-slate-400">
                          Known by: {f.knownBy.length > 0 ? f.knownBy.join(', ') : 'None specified'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSourceId(expandedSourceId === f.id ? null : f.id)
                          }
                          className={`p-1.5 rounded cursor-pointer ${
                            expandedSourceId === f.id
                              ? 'bg-cyan-500/20 text-cyan-300'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                          }`}
                          title="Inspect original conversation turn"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {getItemConfidence(f) !== 'confirmed' && (
                          <button
                            type="button"
                            onClick={() => handleConfirmSingleItem('fact', f.id)}
                            disabled={isSaving || isGenerating}
                            className="p-1.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 cursor-pointer"
                            title="Confirm fact"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setEditingRecord({ section: 'fact', id: f.id, summary: f.summary })
                          }
                          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          title="Edit fact"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFact(f.id)}
                          className="p-1.5 rounded bg-slate-800 hover:bg-red-950 text-red-400 cursor-pointer"
                          title="Remove fact"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {renderSourceInspectionPanel(
                      f.id,
                      f.sourceMessageIds,
                      f.sourceTurnIds,
                      f.evidenceQuote
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 4: Events & Unresolved Tasks */}
          {activeTab === 'events' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowAddEvent(!showAddEvent)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Event / Unresolved Task
                </button>
              </div>

              {showAddEvent && (
                <div className="p-3.5 rounded-xl bg-slate-950 border border-amber-500/40 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={eventCategory}
                      onChange={(e) => setEventCategory(e.target.value as StoryEventCategory)}
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    >
                      <option value="unresolved_task">Unresolved Task / Obligation</option>
                      <option value="class_attendance">Attended Class / Lesson</option>
                      <option value="milestone">Timeline Milestone / First Day</option>
                      <option value="event">Key Story Event</option>
                      <option value="consequence">Consequence / Change</option>
                      <option value="conflict">Ongoing Conflict</option>
                    </select>
                    <input
                      type="text"
                      value={eventParticipants}
                      onChange={(e) => setEventParticipants(e.target.value)}
                      placeholder="Participants / witnesses (comma-separated)"
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={eventSummary}
                    onChange={(e) => setEventSummary(e.target.value)}
                    placeholder="Event or unresolved task description..."
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                  />
                  <input
                    type="text"
                    value={eventConsequences}
                    onChange={(e) => setEventConsequences(e.target.value)}
                    placeholder="Consequences (optional, semicolon-separated)"
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddEvent(false)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveEvent}
                      disabled={isSaving || !eventSummary.trim()}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
                    >
                      Save Event
                    </button>
                  </div>
                </div>
              )}

              {(memory.events || []).length === 0 ? (
                <div className="p-6 text-center text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl">
                  No major events or unresolved tasks recorded yet.
                </div>
              ) : (
                (memory.events || []).map((ev) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                              ev.resolved
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                            }`}
                          >
                            {ev.resolved ? 'Resolved' : 'Unresolved'}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                            {ev.category}
                          </span>
                          {ev.subjectName && (
                            <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/40 text-indigo-300 text-[10px]">
                              {ev.subjectName}
                              {typeof ev.occurrenceNumber === 'number' ? ` #${ev.occurrenceNumber}` : ''}
                            </span>
                          )}
                          {(ev.occurredAt?.inBookDate || ev.inBookDate) ? (
                            <span className="px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-[10px] font-mono">
                              Occurred: {ev.occurredAt?.inBookDate || ev.inBookDate}
                              {(ev.occurredAt?.inBookTimeOfDay || ev.inBookTimeOfDay)
                                ? ` · ${ev.occurredAt?.inBookTimeOfDay || ev.inBookTimeOfDay}`
                                : ''}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-slate-800/80 border border-slate-700 text-slate-400 text-[10px] font-mono">
                              Date Unknown (Historical)
                            </span>
                          )}
                          {(ev.temporalConfidence || ev.occurredAt?.temporalConfidence) && (
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                                (ev.temporalConfidence || ev.occurredAt?.temporalConfidence) === 'confirmed'
                                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                  : (ev.temporalConfidence || ev.occurredAt?.temporalConfidence) === 'inferred'
                                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                  : 'bg-slate-800 border-slate-700 text-slate-400'
                              }`}
                            >
                              Date: {ev.temporalConfidence || ev.occurredAt?.temporalConfidence}
                            </span>
                          )}
                          {ev.temporalStatus && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300 text-[10px] font-mono">
                              {ev.temporalStatus}
                            </span>
                          )}
                          {ev.location && (
                            <span className="px-2 py-0.5 rounded bg-slate-800/80 border border-slate-700 text-slate-300 text-[10px]">
                              @ {ev.location}
                            </span>
                          )}
                          {renderConfidenceAndProvenanceBadges(ev)}
                        </div>
                        {editingRecord?.section === 'event' && editingRecord.id === ev.id ? (
                          <div className="space-y-1.5 pt-1">
                            <textarea
                              rows={2}
                              value={editingRecord.summary}
                              onChange={(e) =>
                                setEditingRecord({ ...editingRecord, summary: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 rounded bg-slate-900 border border-amber-500/50 text-slate-100"
                            />
                            <div className="flex gap-1.5 justify-end">
                              <button
                                type="button"
                                onClick={() => setEditingRecord(null)}
                                className="px-2 py-1 rounded bg-slate-800 text-slate-300 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={handleSaveInlineEdit}
                                className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-bold cursor-pointer"
                              >
                                Save &amp; Confirm
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-slate-100">{ev.summary}</p>
                        )}
                        {ev.participants && ev.participants.length > 0 && (
                          <p className="text-[11px] text-slate-400">
                            Participants: {ev.participants.join(', ')}
                          </p>
                        )}
                        {ev.consequences && ev.consequences.length > 0 && (
                          <p className="text-[11px] text-slate-400">
                            Consequences: {ev.consequences.join('; ')}
                          </p>
                        )}
                        {(typeof ev.recordedAt === 'number' || (ev.recalledAt && ev.recalledAt.length > 0)) && (
                          <p className="text-[10px] text-slate-400 font-mono">
                            {typeof ev.recordedAt === 'number'
                              ? `Recorded: ${new Date(ev.recordedAt).toLocaleDateString()}`
                              : ''}
                            {typeof ev.recordedAt === 'number' && ev.recalledAt && ev.recalledAt.length > 0 ? ' · ' : ''}
                            {ev.recalledAt && ev.recalledAt.length > 0
                              ? `Recalled: ${ev.recalledAt
                                  .map((r) =>
                                    [r.inBookDate, r.inBookTimeOfDay, r.recalledBy ? `by ${r.recalledBy}` : '']
                                      .filter(Boolean)
                                      .join(' ')
                                  )
                                  .join(', ')}`
                              : ''}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSourceId(expandedSourceId === ev.id ? null : ev.id)
                          }
                          className={`p-1.5 rounded cursor-pointer ${
                            expandedSourceId === ev.id
                              ? 'bg-cyan-500/20 text-cyan-300'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                          }`}
                          title="Inspect original conversation turn"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {getItemConfidence(ev) !== 'confirmed' && (
                          <button
                            type="button"
                            onClick={() => handleConfirmSingleItem('event', ev.id)}
                            disabled={isSaving || isGenerating}
                            className="p-1.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 cursor-pointer"
                            title="Confirm event"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setEditingRecord({ section: 'event', id: ev.id, summary: ev.summary })
                          }
                          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          title="Edit event"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleEventResolved(ev.id)}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          {ev.resolved ? 'Reopen' : 'Resolved'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEvent(ev.id)}
                          className="p-1.5 rounded bg-slate-800 hover:bg-red-950 text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {renderSourceInspectionPanel(
                      ev.id,
                      ev.sourceMessageIds,
                      ev.sourceTurnIds,
                      ev.evidenceQuote
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 5: Relationships */}
          {activeTab === 'relationships' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowAddRelationship(!showAddRelationship)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Relationship Shift
                </button>
              </div>

              {showAddRelationship && (
                <div className="p-3.5 rounded-xl bg-slate-950 border border-amber-500/40 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={relCharA}
                      onChange={(e) => setRelCharA(e.target.value)}
                      placeholder="Character 1 (e.g. Fiona)"
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    />
                    <input
                      type="text"
                      value={relCharB}
                      onChange={(e) => setRelCharB(e.target.value)}
                      placeholder="Character 2 (e.g. Blaise Zabini)"
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    />
                    <select
                      value={relType}
                      onChange={(e) => setRelType(e.target.value as RelationshipDevelopmentType)}
                      className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                    >
                      <option value="trust">Trust</option>
                      <option value="alliance">Alliance</option>
                      <option value="conflict">Conflict</option>
                      <option value="betrayal">Betrayal</option>
                      <option value="romantic">Romantic</option>
                      <option value="shared_experience">Shared Experience</option>
                    </select>
                  </div>
                  <textarea
                    rows={2}
                    value={relSummary}
                    onChange={(e) => setRelSummary(e.target.value)}
                    placeholder="Relationship development summary..."
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddRelationship(false)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveRelationship}
                      disabled={isSaving || !relCharA.trim() || !relCharB.trim() || !relSummary.trim()}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
                    >
                      Save Relationship
                    </button>
                  </div>
                </div>
              )}

              {(memory.relationships || []).length === 0 ? (
                <div className="p-6 text-center text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl">
                  No relationship developments recorded yet.
                </div>
              ) : (
                (memory.relationships || []).map((rel) => (
                  <div
                    key={rel.id}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-amber-300">
                            {rel.participants.join(' & ')}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono uppercase">
                            {rel.type}
                          </span>
                          {renderConfidenceAndProvenanceBadges(rel)}
                        </div>
                        {editingRecord?.section === 'relationship' && editingRecord.id === rel.id ? (
                          <div className="space-y-1.5 pt-1">
                            <textarea
                              rows={2}
                              value={editingRecord.summary}
                              onChange={(e) =>
                                setEditingRecord({ ...editingRecord, summary: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 rounded bg-slate-900 border border-amber-500/50 text-slate-100"
                            />
                            <div className="flex gap-1.5 justify-end">
                              <button
                                type="button"
                                onClick={() => setEditingRecord(null)}
                                className="px-2 py-1 rounded bg-slate-800 text-slate-300 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={handleSaveInlineEdit}
                                className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-bold cursor-pointer"
                              >
                                Save &amp; Confirm
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-slate-100">{rel.summary}</p>
                        )}
                        {rel.impact && (
                          <p className="text-[11px] text-slate-400">Impact: {rel.impact}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSourceId(expandedSourceId === rel.id ? null : rel.id)
                          }
                          className={`p-1.5 rounded cursor-pointer ${
                            expandedSourceId === rel.id
                              ? 'bg-cyan-500/20 text-cyan-300'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                          }`}
                          title="Inspect original conversation turn"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {getItemConfidence(rel) !== 'confirmed' && (
                          <button
                            type="button"
                            onClick={() => handleConfirmSingleItem('relationship', rel.id)}
                            disabled={isSaving || isGenerating}
                            className="p-1.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 cursor-pointer"
                            title="Confirm relationship entry"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setEditingRecord({
                              section: 'relationship',
                              id: rel.id,
                              summary: rel.summary,
                            })
                          }
                          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                          title="Edit relationship summary"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const next = JSON.parse(JSON.stringify(memory)) as StoryMemoryState;
                            next.relationships = next.relationships.filter((r) => r.id !== rel.id);
                            await persistMemoryState(next, 'Removed relationship entry.');
                          }}
                          className="p-1.5 rounded bg-slate-800 hover:bg-red-950 text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {renderSourceInspectionPanel(
                      rel.id,
                      rel.sourceMessageIds,
                      rel.sourceTurnIds,
                      rel.evidenceQuote
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
          <span>
            Active memories are automatically injected into every AI generation for this book only.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
