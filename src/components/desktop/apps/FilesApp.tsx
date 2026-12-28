import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CloudUpload,
  Download,
  FileArchive,
  FilePlus,
  FolderPlus,
  Info,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { uploadBlobToCloudinary } from '../../../services/cloudinary';
import { desktopVfs } from '../../../services/containerVfs';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { codePathOf, dirnameOf, fmtBytes, joinPath, normPath, webRootOf } from '../../../utils/desktopLogic';
import { xpDesktopIcon } from '../../../utils/lapseLogic';
import { Modal } from '../../ui/Modal';
import { Button, TextInput } from '../../ui/Primitives';

interface Props {
  initialPath?: string;
}

const PLACES = [
  { label: 'Home', path: '/home/user' },
  { label: 'Documents', path: '/home/user/documents' },
  { label: 'Pictures', path: '/home/user/pictures' },
  { label: 'Web Site', path: '/srv/site' },
  { label: 'Projects', path: '/projects' },
  { label: 'node_modules', path: '/node_modules' },
  { label: 'Root /', path: '/' },
  { label: 'Recycle Bin', path: '/.trash' },
];

export const FilesApp: React.FC<Props> = ({ initialPath = '/home/user' }) => {
  const { vfsVersion, openApp, cloudinaryConfig, addCloudinaryAsset, trashCount } = useDesktopStore();
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [history, setHistory] = useState<string[]>([normPath(initialPath)]);
  const [histIdx, setHistIdx] = useState(0);
  const [addrDraft, setAddrDraft] = useState(normPath(initialPath));
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [searchAll, setSearchAll] = useState(false);
  const [dialog, setDialog] = useState<null | { kind: 'file' | 'folder' | 'rename' | 'info'; value?: string }>(null);
  const [uploading, setUploading] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const addrInputRef = useRef<HTMLInputElement>(null);

  const cwd = history[histIdx] || '/home/user';
  const isTrashView = cwd === '/.trash';

  const navigate = (next: string) => {
    const np = normPath(next);
    if (!desktopVfs.isDir(np) && np !== '/.trash') {
      pushToast('Folder not found', np, 'warning');
      return;
    }
    const sliced = history.slice(0, histIdx + 1);
    if (sliced[sliced.length - 1] !== np) {
      sliced.push(np);
      setHistory(sliced);
      setHistIdx(sliced.length - 1);
    }
    setAddrDraft(np);
    setSelectedPath(null);
  };

  const entries = useMemo(() => {
    void vfsVersion;
    if (isTrashView) return [];
    const q = search.trim().toLowerCase();
    if (!q) return desktopVfs.list(cwd);
    if (searchAll) {
      return desktopVfs.find(`*${q}*`, '/').filter((e) => !e.path.startsWith('/.trash/'));
    }
    return desktopVfs.list(cwd).filter((e) => e.name.toLowerCase().includes(q));
  }, [cwd, isTrashView, search, searchAll, vfsVersion]);

  const trashItems = useMemo(() => {
    void vfsVersion;
    return isTrashView ? desktopVfs.getTrashMeta() : [];
  }, [isTrashView, vfsVersion]);

  const selectedStat = selectedPath ? desktopVfs.stat(selectedPath) : null;

  const handleOpenEntry = (path: string, type: 'file' | 'dir') => {
    if (type === 'dir') {
      navigate(path);
      return;
    }
    if (/\.(md|txt)$/i.test(path)) {
      openApp('notes', { path, title: `Notes — ${path.split('/').pop()}` });
    } else if (/\.html?$/i.test(path)) {
      openApp('browser', { url: `vfs://${path}` });
    } else {
      openApp('editor', { path, title: `Editor — ${path.split('/').pop()}` });
    }
  };

  const handleImportFromDevice = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    for (const file of files) {
      const buf = new Uint8Array(await file.arrayBuffer());
      await desktopVfs.write(joinPath(cwd, file.name), buf, { mime: file.type || undefined });
    }
    pushToast('Imported from device', `${files.length} file(s) saved offline to ${cwd}`, 'success');
    e.target.value = '';
  };

  const handleDownloadSelected = () => {
    try {
      if (selectedStat?.type === 'file') {
        desktopVfs.downloadFileToDevice(selectedStat.path);
        pushToast('Saved to phone/device', selectedStat.name, 'success');
      } else {
        void desktopVfs.downloadZipToDevice(selectedStat?.path || cwd).then((n) => {
          pushToast('ZIP exported', `${n} file(s) downloaded to your device`, 'success');
        });
      }
    } catch (err) {
      pushToast('Download failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleCloudinaryUpload = async () => {
    if (!selectedStat || selectedStat.type !== 'file') {
      pushToast('Select a file first', 'Choose any file to upload to Cloudinary BYOV.', 'info');
      return;
    }
    setUploading(true);
    try {
      const bytes = desktopVfs.readBytes(selectedStat.path);
      const blob = new Blob(
        [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
        { type: selectedStat.mime }
      );
      const asset = await uploadBlobToCloudinary(
        blob,
        selectedStat.name,
        cloudinaryConfig,
        selectedStat.path
      );
      addCloudinaryAsset(asset);
      pushToast('Saved to Cloudinary', asset.secureUrl, 'success');
    } catch (err) {
      pushToast(
        'Cloudinary Upload Failed',
        err instanceof Error ? err.message : String(err),
        'warning'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleCreateOrRename = async () => {
    if (!dialog) return;
    const name = (dialog.value || '').trim();
    if (!name) return;
    try {
      if (dialog.kind === 'file') {
        await desktopVfs.write(joinPath(cwd, name), '');
      } else if (dialog.kind === 'folder') {
        await desktopVfs.mkdir(joinPath(cwd, name));
      } else if (dialog.kind === 'rename' && selectedPath) {
        await desktopVfs.mv(selectedPath, joinPath(dirnameOf(selectedPath), name));
      }
      setDialog(null);
    } catch (err) {
      pushToast('Action failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  return (
    <div
      className="flex-1 flex flex-col min-h-0 bg-canvas text-ink text-xs focus:outline-none"
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
          e.preventDefault();
          addrInputRef.current?.focus();
          addrInputRef.current?.select();
        } else if (e.key === 'F2' && selectedStat && !isTrashView) {
          e.preventDefault();
          setDialog({ kind: 'rename', value: selectedStat.name });
        }
      }}
    >
      {/* Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-2.5 py-2 border-b border-line bg-surface">
        <button
          type="button"
          disabled={histIdx <= 0}
          onClick={() => {
            const idx = histIdx - 1;
            setHistIdx(idx);
            setAddrDraft(history[idx]);
          }}
          aria-label="Back"
          className="p-1.5 rounded hover:bg-elevated disabled:opacity-35 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={histIdx >= history.length - 1}
          onClick={() => {
            const idx = histIdx + 1;
            setHistIdx(idx);
            setAddrDraft(history[idx]);
          }}
          aria-label="Forward"
          className="p-1.5 rounded hover:bg-elevated disabled:opacity-35 cursor-pointer"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={cwd === '/'}
          onClick={() => navigate(dirnameOf(cwd))}
          aria-label="Up one folder"
          className="p-1.5 rounded hover:bg-elevated disabled:opacity-35 cursor-pointer"
        >
          <ArrowUp className="w-3.5 h-3.5" />
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate(addrDraft);
          }}
          className="flex-1 min-w-[140px]"
        >
          <input
            ref={addrInputRef}
            type="text"
            value={addrDraft}
            onChange={(e) => setAddrDraft(e.target.value)}
            aria-label="Folder path"
            title="Press Ctrl+L to focus path bar"
            className="w-full h-7 px-2.5 rounded border border-line bg-canvas font-mono text-[11px] text-ink focus:outline-none focus:border-accent"
          />
        </form>

        <div className="flex items-center gap-1 border border-line rounded px-2 h-7 bg-canvas">
          <Search className="w-3 h-3 text-ink-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            className="w-24 sm:w-32 bg-transparent text-[11px] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setSearchAll((v) => !v)}
            className={`text-[10px] font-mono px-1 rounded cursor-pointer ${
              searchAll ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'
            }`}
            title="Search entire container"
          >
            ALL
          </button>
        </div>
      </div>

      {/* Action Strip */}
      <div className="shrink-0 flex flex-wrap items-center gap-1 px-2.5 py-1.5 border-b border-line bg-elevated/40">
        {!isTrashView ? (
          <>
            <button
              type="button"
              onClick={() => setDialog({ kind: 'file', value: 'untitled.txt' })}
              className="px-2 py-1 rounded hover:bg-elevated flex items-center gap-1 cursor-pointer"
            >
              <FilePlus className="w-3.5 h-3.5 text-accent" />
              <span>File</span>
            </button>
            <button
              type="button"
              onClick={() => setDialog({ kind: 'folder', value: 'new-folder' })}
              className="px-2 py-1 rounded hover:bg-elevated flex items-center gap-1 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
              <span>Folder</span>
            </button>
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => void handleImportFromDevice(e)}
            />
            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              className="px-2 py-1 rounded hover:bg-elevated flex items-center gap-1 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadSelected}
              className="px-2 py-1 rounded hover:bg-elevated flex items-center gap-1 cursor-pointer"
              title="Download selected file or folder ZIP to your phone/device"
            >
              {selectedStat?.type === 'file' ? (
                <Download className="w-3.5 h-3.5" />
              ) : (
                <FileArchive className="w-3.5 h-3.5" />
              )}
              <span>{selectedStat?.type === 'file' ? 'Save to Phone' : 'ZIP Folder'}</span>
            </button>
            <button
              type="button"
              disabled={!selectedStat || selectedStat.type !== 'file' || uploading}
              onClick={() => void handleCloudinaryUpload()}
              className="px-2 py-1 rounded hover:bg-elevated disabled:opacity-40 flex items-center gap-1 cursor-pointer"
              title="Upload to your Cloudinary BYOV bucket"
            >
              <CloudUpload className="w-3.5 h-3.5 text-sky-500" />
              <span>{uploading ? 'Uploading…' : 'Cloud'}</span>
            </button>
            {selectedStat && (
              <>
                <button
                  type="button"
                  onClick={() => setDialog({ kind: 'rename', value: selectedStat.name })}
                  className="px-2 py-1 rounded hover:bg-elevated flex items-center gap-1 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDialog({ kind: 'info' })}
                  className="px-2 py-1 rounded hover:bg-elevated flex items-center gap-1 cursor-pointer"
                >
                  <Info className="w-3.5 h-3.5" />
                  <span>Info</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void desktopVfs.trash(selectedStat.path).then(() => {
                      setSelectedPath(null);
                      pushToast('Moved to Recycle Bin', selectedStat.name, 'info');
                    });
                  }}
                  className="px-2 py-1 rounded hover:bg-rose-500/15 text-rose-500 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </>
            )}
          </>
        ) : (
          <button
            type="button"
            disabled={trashItems.length === 0}
            onClick={() => {
              void desktopVfs.emptyTrash().then(() => {
                pushToast('Recycle Bin emptied', 'All deleted files permanently removed.', 'success');
              });
            }}
            className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Empty Recycle Bin ({trashItems.length})</span>
          </button>
        )}
      </div>

      {/* Main Split: Places + List */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <aside className="w-36 shrink-0 border-r border-line bg-surface/60 p-2 space-y-0.5 overflow-y-auto hidden sm:block">
          {PLACES.map((pl) => (
            <button
              key={pl.path}
              type="button"
              onClick={() => navigate(pl.path)}
              className={`w-full px-2 py-1.5 rounded text-left flex items-center justify-between gap-1 cursor-pointer ${
                cwd === pl.path
                  ? 'bg-accent-soft text-accent font-medium'
                  : 'text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
            >
              <span className="truncate">{pl.label}</span>
              {pl.path === '/.trash' && trashCount > 0 && (
                <span className="font-mono text-[10px] tabular-nums">{trashCount}</span>
              )}
            </button>
          ))}
        </aside>

        <div className="flex-1 overflow-y-auto p-2">
          {isTrashView ? (
            trashItems.length === 0 ? (
              <div className="h-full flex items-center justify-center text-ink-muted text-xs">
                Recycle Bin is empty.
              </div>
            ) : (
              <div className="space-y-1">
                {trashItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-line bg-surface"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{item.name}</div>
                      <div className="text-[11px] font-mono text-ink-muted truncate">
                        from {item.originalPath} · {fmtBytes(item.size)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void desktopVfs.restoreTrash(item.id).then((to) => {
                          pushToast('Restored', to, 'success');
                        });
                      }}
                      className="shrink-0 px-2.5 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore</span>
                    </button>
                  </div>
                ))}
              </div>
            )
          ) : entries.length === 0 ? (
            <div className="h-full flex items-center justify-center text-ink-muted text-xs">
              This folder is empty.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[11px] text-ink-muted">
                  <th className="py-1.5 px-2 font-medium">Name</th>
                  <th className="py-1.5 px-2 font-medium w-24 text-right">Size</th>
                  <th className="py-1.5 px-2 font-medium w-28 hidden md:table-cell">Type</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const selected = selectedPath === entry.path;
                  return (
                    <tr
                      key={entry.path}
                      onClick={() => setSelectedPath(entry.path)}
                      onDoubleClick={() => handleOpenEntry(entry.path, entry.type)}
                      className={`cursor-pointer border-b border-line/50 ${
                        selected ? 'bg-accent-soft text-ink' : 'hover:bg-elevated/60'
                      }`}
                    >
                      <td className="py-1.5 px-2 flex items-center gap-2 min-w-0">
                        <img
                          src={xpDesktopIcon(entry.type === 'dir' ? 'folder' : 'file', 16)}
                          alt=""
                          width={16}
                          height={16}
                          className="w-4 h-4 shrink-0 pointer-events-none"
                          draggable={false}
                        />
                        <span className="truncate font-medium">{entry.name}</span>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums text-[11px] text-ink-muted">
                        {entry.type === 'dir' ? '—' : fmtBytes(entry.size)}
                      </td>
                      <td className="py-1.5 px-2 text-[11px] text-ink-muted hidden md:table-cell truncate">
                        {entry.type === 'dir' ? 'Folder' : entry.mime}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Status bar */}
      <div className="shrink-0 px-3 py-1 border-t border-line bg-surface flex items-center justify-between text-[11px] font-mono text-ink-muted">
        <span>
          {isTrashView ? `${trashItems.length} item(s)` : `${entries.length} item(s)`} · {cwd}
        </span>
        <span>
          Disk: {fmtBytes(desktopVfs.usage.bytes)} ({desktopVfs.usage.files} files)
        </span>
      </div>

      {/* Create / Rename / Info Modal */}
      <Modal
        open={Boolean(dialog)}
        onClose={() => setDialog(null)}
        title={
          dialog?.kind === 'file'
            ? 'New File'
            : dialog?.kind === 'folder'
            ? 'New Folder'
            : dialog?.kind === 'rename'
            ? 'Rename Item'
            : 'Properties'
        }
        maxWidth="sm"
        footer={
          dialog?.kind === 'info' ? (
            <Button variant="primary" size="sm" onClick={() => setDialog(null)}>
              Close
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={() => void handleCreateOrRename()}>
                Confirm
              </Button>
            </>
          )
        }
      >
        {dialog?.kind === 'info' && selectedStat ? (
          <div className="space-y-2 text-xs font-mono">
            <div><span className="text-ink-muted">Name:</span> {selectedStat.name}</div>
            <div><span className="text-ink-muted">Path:</span> {selectedStat.path}</div>
            <div>
              <span className="text-ink-muted">In code:</span>{' '}
              {codePathOf(desktopVfs, selectedStat.path)}
            </div>
            <div>
              <span className="text-ink-muted">Web root:</span>{' '}
              {webRootOf(desktopVfs, selectedStat.path)}
            </div>
            <div><span className="text-ink-muted">Size:</span> {fmtBytes(selectedStat.size)}</div>
            <div><span className="text-ink-muted">MIME:</span> {selectedStat.mime || 'directory'}</div>
          </div>
        ) : (
          <TextInput
            autoFocus
            value={dialog?.value || ''}
            onChange={(e) => setDialog((d) => (d ? { ...d, value: e.target.value } : null))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateOrRename();
            }}
          />
        )}
      </Modal>
    </div>
  );
};
