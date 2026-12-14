import React, { useState } from 'react';
import {
  BookPlus,
  Upload,
  FileArchive,
  ArrowRight,
  ArrowLeft,
  BookOpen,
  Compass,
  UserPlus,
  Play,
  X,
  Check,
  Sparkles,
} from 'lucide-react';

export const PUBLIC_TUTORIAL_DISMISSED_KEY = 'novelcraft_public_tutorial_dismissed_v1';

export interface TutorialStepDefinition {
  id: 'bring_story' | 'build_world' | 'create_character' | 'enter_story';
  number: string;
  title: string;
  headline: string;
  summary: string;
  details: { label: string; description: string }[];
  note?: string;
  actionLabel?: string;
  actionType?: 'create' | 'import' | 'finish';
}

export const PUBLIC_TUTORIAL_STEPS: TutorialStepDefinition[] = [
  {
    id: 'bring_story',
    number: '01',
    title: 'Bring your story',
    headline: 'Import a story you wrote or start a new fictional world',
    summary:
      'Begin with an original book inside NovelCraft, or bring existing story materials in the formats NovelCraft supports.',
    details: [
      {
        label: 'Start an original book',
        description:
          'Define a title, setting, genre, point of view, and narrative tone from scratch.',
      },
      {
        label: 'Book packages (.novelcraft)',
        description:
          'Import standalone NovelCraft book packages including story history, assets, and settings.',
      },
      {
        label: 'Conversation transcripts (.json)',
        description:
          'Import DeepSeek or structured chat JSON exports to continue an existing interactive story.',
      },
      {
        label: 'Story Bible & world notes (.txt, .md, .json)',
        description:
          'Attach lore documents, character guides, or game instructions to anchor continuity.',
      },
    ],
    note: 'Please only import manuscripts you wrote yourself or materials you are authorized to use.',
    actionLabel: 'Import Book or Story',
    actionType: 'import',
  },
  {
    id: 'build_world',
    number: '02',
    title: 'Build your world',
    headline: 'Shape lore, cast, visuals, and AI narration',
    summary:
      'Once your book is created, organize the world details that keep every chapter consistent.',
    details: [
      {
        label: 'Story Bible & Canon Facts',
        description:
          'Record authoritative world rules, relationships, and facts that the AI must respect.',
      },
      {
        label: 'Characters & Backgrounds',
        description:
          'Add character portraits, expressions, outfits, and scene locations in the Assets studio.',
      },
      {
        label: 'Timeline & AI Settings',
        description:
          'Configure in-story dates, locations, AI provider settings, and structured AI Directions.',
      },
    ],
  },
  {
    id: 'create_character',
    number: '03',
    title: 'Create your character',
    headline: 'Step into the world as your own protagonist',
    summary:
      'Define who you are inside the story so every character responds to your identity, voice, and choices.',
    details: [
      {
        label: 'Direct profile or file upload (.txt, .md)',
        description:
          'Write your character sheet inside NovelCraft or upload an existing plain-text profile.',
      },
      {
        label: 'Identity & relationships',
        description:
          'Specify your name, background, personality traits, appearance, and connections to the cast.',
      },
      {
        label: 'Story participation',
        description:
          'Choose first-person, second-person, or third-person narration to match how you like to play.',
      },
    ],
  },
  {
    id: 'enter_story',
    number: '04',
    title: 'Enter the story',
    headline: 'Converse with characters and shape the narrative',
    summary:
      'Open Story Play to experience your world dynamically — one scene and decision at a time.',
    details: [
      {
        label: 'Dynamic dialogue & custom actions',
        description:
          'Pick suggested choices or type any dialogue, action, or inner thought to steer the scene.',
      },
      {
        label: 'Scene controls & Full Screen Play',
        description:
          'Adjust active locations, guide pacing with AI Directions, and immerse yourself in Full Screen mode.',
      },
      {
        label: 'Local-first privacy & backups',
        description:
          'Your books stay private in your browser workspace, with optional backups and account cloud sync.',
      },
    ],
    actionLabel: 'Create Your First Book',
    actionType: 'create',
  },
];

export function shouldShowPublicStartExperience(booksCount: number): boolean {
  return booksCount === 0;
}

export function readTutorialDismissedFlag(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(PUBLIC_TUTORIAL_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeTutorialDismissedFlag(dismissed: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (dismissed) {
      window.localStorage.setItem(PUBLIC_TUTORIAL_DISMISSED_KEY, 'true');
    } else {
      window.localStorage.removeItem(PUBLIC_TUTORIAL_DISMISSED_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

interface PublicStartExperienceProps {
  onCreateOriginalBook: () => void;
  onImportBookOrStory: () => void;
  onOpenBackupRestore: () => void;
}

export const PublicStartExperience: React.FC<PublicStartExperienceProps> = ({
  onCreateOriginalBook,
  onImportBookOrStory,
  onOpenBackupRestore,
}) => {
  const [tutorialDismissed, setTutorialDismissed] = useState<boolean>(() =>
    readTutorialDismissedFlag()
  );
  const [activeStepIndex, setActiveStepIndex] = useState<number>(0);

  const currentStep = PUBLIC_TUTORIAL_STEPS[activeStepIndex] || PUBLIC_TUTORIAL_STEPS[0];

  const handleSkipTutorial = () => {
    setTutorialDismissed(true);
    writeTutorialDismissedFlag(true);
  };

  const handleReopenTutorial = () => {
    setActiveStepIndex(0);
    setTutorialDismissed(false);
    writeTutorialDismissedFlag(false);
  };

  const renderStepIcon = (stepId: TutorialStepDefinition['id']) => {
    switch (stepId) {
      case 'bring_story':
        return <BookOpen className="w-4 h-4" />;
      case 'build_world':
        return <Compass className="w-4 h-4" />;
      case 'create_character':
        return <UserPlus className="w-4 h-4" />;
      case 'enter_story':
        return <Play className="w-4 h-4" />;
    }
  };

  return (
    <div className="max-w-5xl mx-auto py-4 sm:py-8 space-y-10">
      {/* Editorial Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-800/90 bg-gradient-to-b from-slate-900/95 via-slate-950 to-slate-950 px-6 py-10 sm:px-12 sm:py-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 right-0 h-72 w-72 rounded-full bg-amber-500/8 blur-3xl"
        />
        <div className="relative max-w-3xl space-y-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-400/90">
            NovelCraft Interactive Fiction Studio
          </p>

          <h1 className="font-serif text-3xl sm:text-4xl lg:text-[2.75rem] font-bold leading-[1.15] tracking-tight text-slate-100">
            Enter a book you love, or build a fictional world of your own.
          </h1>

          <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
            Import a story you wrote or are authorized to explore, create your own character,
            and step directly into the narrative — conversing with characters and shaping how
            every chapter unfolds.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onCreateOriginalBook}
              className="px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors flex items-center gap-2 cursor-pointer"
            >
              <BookPlus className="w-4 h-4" />
              <span>Create Original Book</span>
            </button>

            <button
              type="button"
              onClick={onImportBookOrStory}
              className="px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-100 border border-slate-700 font-medium text-sm transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-amber-400" />
              <span>Import Book or Story</span>
            </button>

            <button
              type="button"
              onClick={onOpenBackupRestore}
              className="px-4 py-3 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-900/70 font-medium text-sm transition-colors flex items-center gap-2 cursor-pointer"
            >
              <FileArchive className="w-4 h-4 text-slate-400" />
              <span>Restore Backup</span>
            </button>
          </div>
        </div>
      </section>

      {/* Interactive 4-Step Tutorial OR Clean Empty Workspace */}
      {!tutorialDismissed ? (
        <section
          aria-label="Getting Started Guide"
          className="rounded-2xl border border-slate-800/90 bg-slate-900/50 overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <h2 className="font-serif text-base sm:text-lg font-bold text-slate-100">
                How NovelCraft Works
              </h2>
              <span className="text-xs text-slate-400">
                Step {activeStepIndex + 1} of {PUBLIC_TUTORIAL_STEPS.length}
              </span>
            </div>

            <button
              type="button"
              onClick={handleSkipTutorial}
              className="text-xs text-slate-400 hover:text-slate-100 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-800/80 transition-colors cursor-pointer"
            >
              <span>Skip Tutorial</span>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Step Selector Rail */}
            <nav
              aria-label="Tutorial steps"
              className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-800/80 p-3 sm:p-4 flex lg:flex-col gap-1.5 overflow-x-auto"
            >
              {PUBLIC_TUTORIAL_STEPS.map((step, index) => {
                const isActive = index === activeStepIndex;
                const isCompleted = index < activeStepIndex;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setActiveStepIndex(index)}
                    className={`text-left px-3.5 py-3 rounded-xl transition-colors flex items-center gap-3 shrink-0 lg:shrink cursor-pointer border ${
                      isActive
                        ? 'bg-amber-500/12 border-amber-500/40 text-slate-100'
                        : 'bg-transparent border-transparent hover:bg-slate-800/60 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${
                        isActive
                          ? 'bg-amber-500 text-slate-950'
                          : isCompleted
                          ? 'bg-slate-800 text-amber-400'
                          : 'bg-slate-900 text-slate-500 border border-slate-800'
                      }`}
                    >
                      {isCompleted ? <Check className="w-3.5 h-3.5" /> : step.number}
                    </span>
                    <div className="min-w-0">
                      <p
                        className={`text-xs font-semibold truncate ${
                          isActive ? 'text-amber-300' : 'text-slate-200'
                        }`}
                      >
                        {step.title}
                      </p>
                      <p className="text-[11px] text-slate-500 hidden lg:block truncate">
                        Step {index + 1}
                      </p>
                    </div>
                  </button>
                );
              })}
            </nav>

            {/* Active Step Content */}
            <div className="lg:col-span-8 p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-amber-400 text-xs font-semibold uppercase tracking-wider">
                    {renderStepIcon(currentStep.id)}
                    <span>
                      Step {currentStep.number} — {currentStep.title}
                    </span>
                  </div>
                  <h3 className="font-serif text-xl sm:text-2xl font-bold text-slate-100">
                    {currentStep.headline}
                  </h3>
                  <p className="text-sm text-slate-300 leading-relaxed">{currentStep.summary}</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {currentStep.details.map((item) => (
                    <div
                      key={item.label}
                      className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/80 space-y-1"
                    >
                      <p className="text-xs font-semibold text-slate-100">{item.label}</p>
                      <p className="text-xs text-slate-400 leading-relaxed">{item.description}</p>
                    </div>
                  ))}
                </div>

                {currentStep.note && (
                  <p className="text-xs text-slate-400 pt-1">{currentStep.note}</p>
                )}
              </div>

              {/* Footer Controls */}
              <div className="pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setActiveStepIndex((prev) => Math.max(0, prev - 1))}
                  disabled={activeStepIndex === 0}
                  className="px-3.5 py-2 rounded-lg border border-slate-800 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Previous</span>
                </button>

                <div className="flex items-center gap-2.5">
                  {currentStep.actionType === 'import' && (
                    <button
                      type="button"
                      onClick={onImportBookOrStory}
                      className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold cursor-pointer"
                    >
                      {currentStep.actionLabel}
                    </button>
                  )}

                  {activeStepIndex < PUBLIC_TUTORIAL_STEPS.length - 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setActiveStepIndex((prev) =>
                          Math.min(PUBLIC_TUTORIAL_STEPS.length - 1, prev + 1)
                        )
                      }
                      className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>Next Step</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onCreateOriginalBook}
                      className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{currentStep.actionLabel || 'Create Your First Book'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section
          aria-label="Empty Workspace"
          className="rounded-2xl border border-slate-800/90 bg-slate-900/40 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-lg sm:text-xl font-bold text-slate-100">
                Your workspace is ready
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                Start your first book below, import an existing story package or transcript, or restore a previous workspace backup.
              </p>
            </div>
            <button
              type="button"
              onClick={handleReopenTutorial}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 underline-offset-4 hover:underline cursor-pointer"
            >
              Show 4-Step Guide
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={onCreateOriginalBook}
              className="text-left p-5 rounded-xl bg-slate-950/90 border border-slate-800 hover:border-amber-500/50 transition-colors space-y-2.5 cursor-pointer group"
            >
              <BookPlus className="w-5 h-5 text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-100 group-hover:text-amber-300 transition-colors">
                Create an Original Book
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Build a new fictional setting, attach optional Story Bible notes, and start playing from Chapter 1.
              </p>
            </button>

            <button
              type="button"
              onClick={onImportBookOrStory}
              className="text-left p-5 rounded-xl bg-slate-950/90 border border-slate-800 hover:border-amber-500/50 transition-colors space-y-2.5 cursor-pointer group"
            >
              <Upload className="w-5 h-5 text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-100 group-hover:text-amber-300 transition-colors">
                Import Book or Transcript
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Load a <code className="text-slate-300">.novelcraft</code> book package or a <code className="text-slate-300">.json</code> transcript with optional Story Bible files.
              </p>
            </button>

            <button
              type="button"
              onClick={onOpenBackupRestore}
              className="text-left p-5 rounded-xl bg-slate-950/90 border border-slate-800 hover:border-amber-500/50 transition-colors space-y-2.5 cursor-pointer group"
            >
              <FileArchive className="w-5 h-5 text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-100 group-hover:text-amber-300 transition-colors">
                Restore a Workspace Backup
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Returning from another device? Restore a full NovelCraft backup archive or sign in to sync your cloud library.
              </p>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
