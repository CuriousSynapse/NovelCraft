import React, { useRef, useState } from 'react';
import { BookDiarySettings, CustomFontAsset } from '../../types/vn';
import {
  formatFontFileSize,
  getDiaryFontFamilyCss,
  uploadCustomFontFromFile,
  deleteCustomFontAsset,
} from '../../services/customFontService';
import { assetRepository } from '../../services/storage/assetRepository';
import {
  AlertCircle,
  Check,
  FileType,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';

interface DiaryFontSettingsModalProps {
  bookTitle: string;
  diarySettings: BookDiarySettings;
  fonts: CustomFontAsset[];
  onSelectFont: (fontId: string | null) => Promise<void> | void;
  onUpdateTypography: (patch: Partial<BookDiarySettings>) => Promise<void> | void;
  onFontsChanged: () => Promise<void> | void;
  onClose: () => void;
}

export const DiaryFontSettingsModal: React.FC<DiaryFontSettingsModalProps> = ({
  bookTitle,
  diarySettings,
  fonts,
  onSelectFont,
  onUpdateTypography,
  onFontsChanged,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const selectedFont = fonts.find((f) => f.id === diarySettings.selectedFontId) || null;
  const activeFontCss = getDiaryFontFamilyCss(selectedFont);
  const fontSizePx = diarySettings.fontSizePx ?? 20;
  const lineHeight = diarySettings.lineHeight ?? 1.65;

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setIsUploading(true);

    try {
      let lastUploaded: CustomFontAsset | null = null;
      let anyDedup = false;

      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        const res = await uploadCustomFontFromFile(file, assetRepository);
        lastUploaded = res.font;
        if (res.deduplicated) anyDedup = true;
      }

      await onFontsChanged();
      if (lastUploaded) {
        await onSelectFont(lastUploaded.id);
        setStatusMessage(
          anyDedup
            ? `Reused existing "${lastUploaded.displayName}" without duplicating font data and applied it to ${bookTitle}.`
            : `Uploaded "${lastUploaded.displayName}" and applied it to ${bookTitle}.`
        );
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to load custom font file.');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDeleteFont = async (font: CustomFontAsset) => {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await deleteCustomFontAsset(font.id, assetRepository);
      setConfirmDeleteId(null);
      if (diarySettings.selectedFontId === font.id) {
        await onSelectFont(null);
      }
      await onFontsChanged();
      setStatusMessage(`Removed "${font.displayName}" from your workspace font library.`);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to delete font.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="diary-font-settings-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden my-6">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3
              id="diary-font-settings-title"
              className="text-base font-bold text-slate-100 flex items-center gap-2"
            >
              <Type className="w-4 h-4 text-amber-400" />
              Diary Font Settings
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Upload local <code className="text-slate-300">.ttf</code>,{' '}
              <code className="text-slate-300">.otf</code>, or{' '}
              <code className="text-slate-300">.woff2</code> fonts. Selected font is saved per book (
              <span className="text-amber-300">{bookTitle}</span>).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Font Settings"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto">
          {errorMessage && (
            <div className="p-3 rounded-xl bg-red-950/70 border border-red-800 text-red-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {statusMessage && (
            <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-800/80 text-emerald-200 text-xs flex items-start gap-2">
              <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{statusMessage}</span>
            </div>
          )}

          {/* Upload Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            className={`p-4 rounded-xl border border-dashed transition-colors flex flex-col sm:flex-row items-center justify-between gap-3 ${
              isDragging
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-slate-700 bg-slate-950/70'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-slate-800 flex items-center justify-center text-amber-400 shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-200">
                  Upload Handwriting or Script Font
                </p>
                <p className="text-[11px] text-slate-400">
                  Stored locally in IndexedDB (.ttf, .otf, .woff2 · up to 25 MB). Works offline.
                </p>
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ttf,.otf,.woff2"
              multiple
              onChange={(e) => handleFiles(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            >
              {isUploading ? 'Loading Font...' : 'Choose Font File'}
            </button>
          </div>

          {/* Live Handwriting Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Live Page Preview</span>
              <span className="text-slate-300 font-medium">
                {selectedFont ? selectedFont.displayName : 'Default Cursive Fallback'}
              </span>
            </div>
            <div
              className="p-4 rounded-xl border border-amber-900/40 bg-[#ead6b3] text-[#26180f] shadow-inner"
              style={{
                fontFamily: activeFontCss,
                fontSize: `${fontSizePx}px`,
                lineHeight,
              }}
            >
              <p className="opacity-85">Sep. 1, 1995, Friday, afternoon</p>
              <p className="mt-1">
                Dear Diary, the parchment ink settles smoothly across the page...
              </p>
            </div>
          </div>

          {/* Typography Size & Spacing for this Book */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-950/60 border border-slate-800">
            <label className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-medium">Handwriting Size</span>
                <span className="text-amber-300 font-mono tabular-nums">{fontSizePx}px</span>
              </div>
              <input
                type="range"
                min={14}
                max={30}
                step={1}
                value={fontSizePx}
                onChange={(e) =>
                  onUpdateTypography({ fontSizePx: parseInt(e.target.value, 10) || 20 })
                }
                className="w-full accent-amber-400 cursor-pointer"
              />
            </label>

            <label className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-medium">Line Spacing</span>
                <span className="text-amber-300 font-mono tabular-nums">
                  {lineHeight.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={1.3}
                max={2.1}
                step={0.05}
                value={lineHeight}
                onChange={(e) =>
                  onUpdateTypography({ lineHeight: parseFloat(e.target.value) || 1.65 })
                }
                className="w-full accent-amber-400 cursor-pointer"
              />
            </label>
          </div>

          {/* Available Fonts List */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-300">
              Available Fonts ({fonts.length + 1})
            </p>

            {/* Built-in Cursive Fallback */}
            <div
              className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                !selectedFont
                  ? 'bg-amber-500/10 border-amber-500/40'
                  : 'bg-slate-950/50 border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-100">
                    Default Cursive Fallback
                  </span>
                  {!selectedFont && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold">
                      Active
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  System cursive script fallback when no custom font is chosen
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSelectFont(null)}
                disabled={!selectedFont}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 transition-colors ${
                  !selectedFont
                    ? 'bg-slate-800 text-slate-400 cursor-default'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer'
                }`}
              >
                {!selectedFont ? 'Selected' : 'Use'}
              </button>
            </div>

            {/* Uploaded Fonts */}
            {fonts.map((font) => {
              const isSelected = diarySettings.selectedFontId === font.id;
              const isConfirmingDelete = confirmDeleteId === font.id;
              return (
                <div
                  key={font.id}
                  className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-amber-500/10 border-amber-500/40'
                      : 'bg-slate-950/50 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="min-w-0 flex items-start gap-2.5">
                    <FileType className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {font.displayName}
                        </span>
                        <span className="text-[10px] font-mono uppercase text-slate-400">
                          .{font.format} · {formatFontFileSize(font.sizeBytes)}
                        </span>
                        {isSelected && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold">
                            Active
                          </span>
                        )}
                      </div>
                      <p
                        className="text-sm text-slate-300 truncate mt-1"
                        style={{ fontFamily: getDiaryFontFamilyCss(font) }}
                      >
                        The quick brown fox jumps over the lazy dog — 1995
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 justify-end">
                    {isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDeleteFont(font)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectFont(font.id)}
                          disabled={isSelected}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            isSelected
                              ? 'bg-slate-800 text-amber-300 cursor-default'
                              : 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold cursor-pointer'
                          }`}
                        >
                          {isSelected ? 'Selected' : 'Use'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(font.id)}
                          aria-label={`Delete font ${font.displayName}`}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-red-950/70 text-slate-400 hover:text-red-300 border border-slate-700/80 transition-colors cursor-pointer"
                          title="Delete uploaded font"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-800 bg-slate-950/50 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
