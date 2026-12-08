import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  BookOpen,
  Clock,
  MessageSquare,
  CheckCircle,
  RefreshCw,
  FileText,
  FileCode,
  FileSpreadsheet,
  File,
  Eye,
  ExternalLink,
  FolderOpen,
  Download,
  Search,
  Loader2,
  FolderArchive,
} from 'lucide-react';
import type { Course, CourseMaterial } from '../types.ts';
import {
  fetchCourseMaterialsAPI,
  openMaterialExternallyAPI,
  redownloadMaterialAPI,
} from '../utils/api-client.ts';
import { PdfViewerModal } from './PdfViewerModal.tsx';

interface CourseDetailModalProps {
  course: Course | null;
  onClose: () => void;
  onTriggerSync: (courseId: string) => Promise<void> | void;
  syncDisabled: boolean;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileIcon(ext: string) {
  const lower = ext.toLowerCase();
  if (lower === 'pdf') return <FileText className="w-4 h-4 text-rose-500" />;
  if (lower === 'ipynb' || lower === 'py' || lower === 'js' || lower === 'ts') {
    return <FileCode className="w-4 h-4 text-sky-600" />;
  }
  if (lower === 'csv' || lower === 'xlsx' || lower === 'xls') {
    return <FileSpreadsheet className="w-4 h-4 text-emerald-600" />;
  }
  if (lower === 'zip' || lower === 'rar' || lower === '7z') {
    return <FolderArchive className="w-4 h-4 text-amber-600" />;
  }
  return <File className="w-4 h-4 text-purple-600" />;
}

export const CourseDetailModal: React.FC<CourseDetailModalProps> = ({
  course,
  onClose,
  onTriggerSync,
  syncDisabled,
}) => {
  const [activeTab, setActiveTab] = useState<'materials' | 'overview'>('materials');
  const [materials, setMaterials] = useState<CourseMaterial[]>([]);
  const [courseUrl, setCourseUrl] = useState<string | null>(null);
  const [loadingMaterials, setLoadingMaterials] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'pdf' | 'other'>('all');
  const [previewPdf, setPreviewPdf] = useState<CourseMaterial | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadMaterials = async (courseId: string) => {
    setLoadingMaterials(true);
    try {
      const data = await fetchCourseMaterialsAPI(courseId);
      if (data) {
        setMaterials(data.materials);
        setCourseUrl(data.courseUrl || null);
      } else {
        setMaterials([]);
      }
    } finally {
      setLoadingMaterials(false);
    }
  };

  useEffect(() => {
    if (!course) return;
    setActiveTab('materials');
    setSearch('');
    setTypeFilter('all');
    setFeedback(null);
    void loadMaterials(course.id);
  }, [course?.id]);

  useEffect(() => {
    if (!course || previewPdf) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [course, previewPdf, onClose]);

  const filteredGrouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = materials.filter((m) => {
      if (typeFilter === 'pdf' && !m.isPdf) return false;
      if (typeFilter === 'other' && m.isPdf) return false;
      if (q && !m.fileName.toLowerCase().includes(q) && !m.sectionName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const groups = new Map<string, CourseMaterial[]>();
    for (const item of filtered) {
      const sec = item.sectionName || 'Course Materials';
      const arr = groups.get(sec) || [];
      arr.push(item);
      groups.set(sec, arr);
    }
    return Array.from(groups.entries());
  }, [materials, search, typeFilter]);

  if (!course) return null;

  const pdfCount = materials.filter((m) => m.isPdf).length;
  const cachedCount = materials.filter((m) => m.isCached).length;
  const moodleLink = courseUrl || course.url || null;

  const handleOpenExternal = async (mat: CourseMaterial, reveal = false) => {
    const res = await openMaterialExternallyAPI(mat.id, reveal);
    if (!res.success) {
      setFeedback(res.error || 'Could not open file.');
      setTimeout(() => setFeedback(null), 3000);
    }
  };

  const handleRedownload = async (mat: CourseMaterial) => {
    setDownloadingId(mat.id);
    setFeedback(null);
    try {
      const res = await redownloadMaterialAPI(mat.id);
      if (res.success && res.material) {
        setMaterials((prev) => prev.map((m) => (m.id === mat.id ? res.material! : m)));
        setFeedback(`Downloaded "${mat.fileName}"`);
      } else {
        setFeedback(res.error || 'Could not download file from Moodle.');
      }
      setTimeout(() => setFeedback(null), 3500);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleSyncClick = async () => {
    await onTriggerSync(course.id);
    await loadMaterials(course.id);
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 ios-glass-backdrop"
        onClick={onClose}
      >
        <div
          className="ios-glass-modal rounded-3xl w-full max-w-3xl max-h-[88vh] p-6 relative flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={onClose}
            className="absolute top-5 right-5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Header */}
          <div className="pr-10 shrink-0">
            <div className="flex items-center gap-2 mb-1.5 flex-wrap">
              <span className="text-[11px] font-bold text-purple-700 px-2.5 py-0.5 rounded-full bg-pastel-purple border border-pastel-purple-border">
                {course.code}
              </span>
              <span
                className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full ${
                  course.isMonitored
                    ? 'bg-pastel-emerald text-emerald-800 border border-pastel-emerald-border'
                    : 'bg-slate-100 text-slate-500 border border-slate-200'
                }`}
              >
                {course.status}
              </span>
              <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                {cachedCount}/{materials.length} cached locally
              </span>
            </div>

            <h3 className="text-lg font-bold text-slate-900">{course.name}</h3>
            <p className="text-xs text-slate-500 mt-0.5 truncate">{course.subtext}</p>
          </div>

          {/* Tabs */}
          <div className="flex items-center gap-2 mt-4 pb-3 border-b border-slate-200/70 shrink-0">
            <button
              onClick={() => setActiveTab('materials')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'materials'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Course Materials ({materials.length})</span>
            </button>
            <button
              onClick={() => setActiveTab('overview')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'overview'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Overview &amp; Sync</span>
            </button>
          </div>

          {/* Tab Content */}
          <div className="flex-1 overflow-y-auto mt-4 pr-1 custom-scrollbar">
            {activeTab === 'materials' ? (
              <div className="space-y-3">
                {/* Search + Filter */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter slides, tutorials, notebooks..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 outline-none focus:ring-2 focus:ring-purple-400/40"
                    />
                  </div>
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-[11px] font-semibold">
                    <button
                      onClick={() => setTypeFilter('all')}
                      className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                        typeFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      All ({materials.length})
                    </button>
                    <button
                      onClick={() => setTypeFilter('pdf')}
                      className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                        typeFilter === 'pdf' ? 'bg-white text-rose-600 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      PDFs ({pdfCount})
                    </button>
                    <button
                      onClick={() => setTypeFilter('other')}
                      className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                        typeFilter === 'other' ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Other ({materials.length - pdfCount})
                    </button>
                  </div>
                </div>

                {feedback && (
                  <div className="text-[11px] font-medium px-3 py-2 rounded-xl bg-purple-50 text-purple-800 border border-purple-200">
                    {feedback}
                  </div>
                )}

                {loadingMaterials ? (
                  <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
                    <Loader2 className="w-5 h-5 animate-spin text-purple-600" />
                    <span>Loading local course materials...</span>
                  </div>
                ) : filteredGrouped.length === 0 ? (
                  <div className="py-10 text-center bg-slate-50 rounded-2xl border border-slate-200/70 space-y-2">
                    <FileText className="w-7 h-7 text-slate-300 mx-auto" />
                    <p className="text-xs font-semibold text-slate-700">
                      {materials.length === 0 ? 'No materials synced for this course yet.' : 'No files match your filter.'}
                    </p>
                    {materials.length === 0 && (
                      <p className="text-[11px] text-slate-500">
                        Click "Sync Now" below to fetch PDFs and lecture files from Moodle.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {filteredGrouped.map(([section, items]) => (
                      <div key={section} className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1 flex items-center justify-between">
                          <span>{section}</span>
                          <span className="text-[10px] font-semibold text-slate-400">{items.length} file{items.length > 1 ? 's' : ''}</span>
                        </div>
                        <div className="space-y-1.5">
                          {items.map((mat) => (
                            <div
                              key={mat.id}
                              className="p-2.5 rounded-2xl bg-slate-50/90 hover:bg-slate-100/90 border border-slate-200/70 flex items-center justify-between gap-3 transition-colors"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-8 h-8 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center shrink-0">
                                  {getFileIcon(mat.extension)}
                                </div>
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-slate-900 truncate" title={mat.fileName}>
                                    {mat.fileName}
                                  </div>
                                  <div className="text-[10px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                                    <span className="uppercase font-bold text-slate-600">{mat.extension}</span>
                                    {mat.fileSizeBytes > 0 && (
                                      <>
                                        <span>•</span>
                                        <span>{formatBytes(mat.fileSizeBytes)}</span>
                                      </>
                                    )}
                                    <span>•</span>
                                    <span className={mat.isCached ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                                      {mat.isCached ? 'Offline ready' : 'Cleaned (on-demand)'}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {mat.isCached ? (
                                  <>
                                    {mat.isPdf && (
                                      <button
                                        onClick={() => setPreviewPdf(mat)}
                                        className="px-2.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                                        title="Preview PDF inside AcademiaOS"
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                        <span>Preview</span>
                                      </button>
                                    )}
                                    <button
                                      onClick={() => void handleOpenExternal(mat, false)}
                                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                                        mat.isPdf
                                          ? 'bg-white hover:bg-slate-200/70 text-slate-700 border border-slate-200'
                                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                                      }`}
                                      title="Open with system default app"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      <span>Open With</span>
                                    </button>
                                    <button
                                      onClick={() => void handleOpenExternal(mat, true)}
                                      className="p-1.5 rounded-xl bg-white hover:bg-slate-200/70 text-slate-600 border border-slate-200 cursor-pointer transition-colors"
                                      title="Show in Explorer"
                                    >
                                      <FolderOpen className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    onClick={() => void handleRedownload(mat)}
                                    disabled={downloadingId === mat.id}
                                    className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    {downloadingId === mat.id ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Download className="w-3.5 h-3.5" />
                                    )}
                                    <span>{downloadingId === mat.id ? 'Fetching...' : 'Download'}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="bg-slate-50/90 p-4 rounded-2xl border border-slate-200/70 space-y-2 text-xs">
                  <div className="text-slate-600 font-bold text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-purple-600" />
                    Syllabus Summary &amp; Scope
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {course.syllabusSummary || 'Full course catalog syllabus parsed into local SQLite cache.'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-pastel-amber/40 p-3.5 rounded-2xl border border-pastel-amber-border">
                    <span className="text-slate-500 text-[10px] font-semibold uppercase block">
                      Discussion Threads
                    </span>
                    <span className="text-slate-900 font-bold flex items-center gap-1.5 mt-1">
                      <MessageSquare className="w-3.5 h-3.5 text-amber-600" />
                      {course.discussionCount ?? 8} active posts
                    </span>
                  </div>
                  <div className="bg-pastel-emerald/40 p-3.5 rounded-2xl border border-pastel-emerald-border">
                    <span className="text-slate-500 text-[10px] font-semibold uppercase block">
                      LMS Sync Status
                    </span>
                    <span className="text-emerald-800 font-bold flex items-center gap-1.5 mt-1">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                      Daily 10 PM + Startup Catch-Up
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-4 border-t border-slate-200/70 text-xs text-slate-500 shrink-0">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              Last synced: {course.lastScraped}
            </span>
            <div className="flex items-center gap-2">
              {moodleLink && (
                <a
                  href={moodleLink}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold flex items-center gap-1.5 transition-colors"
                  title="Open course on Moodle for quizzes, forums, or submissions"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open on Moodle</span>
                </a>
              )}
              <button
                onClick={() => void handleSyncClick()}
                disabled={syncDisabled}
                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-sm disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncDisabled ? 'animate-spin' : ''}`} />
                <span>{syncDisabled ? 'Syncing...' : 'Sync Now'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <PdfViewerModal material={previewPdf} onClose={() => setPreviewPdf(null)} />
    </>
  );
};
