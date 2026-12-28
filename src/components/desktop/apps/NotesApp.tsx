import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CloudUpload, Eye, FilePlus, Pencil, Save, Trash2 } from 'lucide-react';
import { uploadBlobToCloudinary } from '../../../services/cloudinary';
import { desktopVfs } from '../../../services/containerVfs';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';

interface Props {
  initialPath?: string;
}

export const NotesApp: React.FC<Props> = ({ initialPath = '/home/user/notes.md' }) => {
  const vfsVersion = useDesktopStore((s) => s.vfsVersion);
  const cloudinaryConfig = useDesktopStore((s) => s.cloudinaryConfig);
  const addCloudinaryAsset = useDesktopStore((s) => s.addCloudinaryAsset);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const notes = useMemo(() => {
    void vfsVersion;
    return desktopVfs
      .listDeep('/home/user', { filesOnly: true })
      .filter((f) => /\.(md|txt)$/i.test(f.path));
  }, [vfsVersion]);

  const [selected, setSelected] = useState<string>(
    desktopVfs.isFile(initialPath) ? initialPath : notes[0]?.path || '/home/user/notes.md'
  );
  const [draft, setDraft] = useState<string | null>(null);
  const [mode, setMode] = useState<'edit' | 'preview' | 'split'>('split');
  const [syncing, setSyncing] = useState(false);

  const content =
    draft !== null
      ? draft
      : desktopVfs.isFile(selected)
      ? desktopVfs.readText(selected)
      : '';

  const save = async (text = content) => {
    await desktopVfs.write(selected, text);
    setDraft(null);
    pushToast('Note saved', selected.split('/').pop() || selected, 'success');
  };

  const syncToCloud = async () => {
    setSyncing(true);
    try {
      await desktopVfs.write(selected, content);
      setDraft(null);
      const name = selected.split('/').pop() || 'note.md';
      const blob = new Blob([content], { type: 'text/markdown' });
      const asset = await uploadBlobToCloudinary(blob, name, cloudinaryConfig, selected);
      addCloudinaryAsset(asset);
      pushToast('Note synced to Cloudinary', asset.secureUrl, 'success');
    } catch (err) {
      pushToast(
        'Cloud sync unavailable',
        err instanceof Error ? err.message : 'Saved locally to container.',
        'warning'
      );
    } finally {
      setSyncing(false);
    }
  };

  const createNote = async () => {
    const path = `/home/user/note-${Date.now().toString(36).slice(-4)}.md`;
    await desktopVfs.write(path, '# New Note\n\n');
    setSelected(path);
    setDraft(null);
  };

  const deleteNote = async () => {
    if (!desktopVfs.isFile(selected)) return;
    await desktopVfs.trash(selected);
    const remaining = notes.filter((n) => n.path !== selected);
    setSelected(remaining[0]?.path || '/home/user/notes.md');
    setDraft(null);
    pushToast('Moved to Recycle Bin', selected.split('/').pop() || selected, 'info');
  };

  return (
    <div
      className="flex-1 flex flex-col min-h-0 bg-canvas text-ink text-xs"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 border-b border-line bg-surface">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void createNote()}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
          >
            <FilePlus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
          <button
            type="button"
            onClick={() => void save()}
            className="px-2 py-1 rounded bg-accent text-white hover:bg-accent-hover flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void syncToCloud()}
            className="px-2 py-1 rounded border border-line hover:bg-elevated disabled:opacity-50 flex items-center gap-1 cursor-pointer"
            title="Sync note to Cloudinary BYOV"
          >
            <CloudUpload className="w-3.5 h-3.5 text-sky-500" />
            <span>{syncing ? 'Syncing…' : 'Cloud'}</span>
          </button>
          <button
            type="button"
            onClick={() => void deleteNote()}
            className="px-2 py-1 rounded border border-line hover:bg-rose-500/15 text-rose-500 cursor-pointer"
            aria-label="Delete note"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 bg-canvas border border-line rounded p-0.5">
          {(['edit', 'split', 'preview'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-2 py-0.5 rounded capitalize cursor-pointer flex items-center gap-1 ${
                mode === m ? 'bg-surface text-ink font-medium shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {m === 'edit' ? <Pencil className="w-3 h-3" /> : m === 'preview' ? <Eye className="w-3 h-3" /> : null}
              <span>{m}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <aside className="w-40 shrink-0 border-r border-line bg-surface/60 overflow-y-auto p-1.5 space-y-0.5 hidden sm:block">
          {notes.map((n) => (
            <button
              key={n.path}
              type="button"
              onClick={() => {
                setSelected(n.path);
                setDraft(null);
              }}
              className={`w-full px-2 py-1.5 rounded text-left truncate cursor-pointer ${
                selected === n.path
                  ? 'bg-accent-soft text-accent font-medium'
                  : 'text-ink-secondary hover:bg-elevated'
              }`}
            >
              {n.name}
            </button>
          ))}
        </aside>

        <div className="flex-1 flex min-w-0 min-h-0">
          {mode !== 'preview' && (
            <textarea
              value={content}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                if (draft !== null) void save(draft);
              }}
              placeholder="Write Markdown notes…"
              className="flex-1 min-w-0 p-4 bg-canvas text-ink font-mono text-[12px] leading-relaxed focus:outline-none resize-none"
            />
          )}
          {mode !== 'edit' && (
            <div className="flex-1 min-w-0 p-4 overflow-y-auto border-l border-line bg-surface prose prose-sm dark:prose-invert max-w-none text-xs leading-relaxed">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
