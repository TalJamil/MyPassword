import React, { useState } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useVault } from '../context/VaultContext';
import { useTheme } from '../context/ThemeContext';
import ConfirmDialog from './ConfirmDialog';
import { KeyRound, Plus, Shuffle, Lock, FolderOpen, FolderPlus, Trash2, Pencil, Sun, Moon, X, Check, ImagePlus, Shield, Star, ShieldCheck } from 'lucide-react';

const FOLDER_ICONS = [
  '📁', '🔑', '🌐', '💳', '🏦', '📧', '🎮',
  '🛒', '📱', '💼', '🏠', '🎓', '🏥', '✈️',
  '🎵', '📸', '🔒', '⭐', '💡', '🎯', '🚀',
  '🛡️', '💻', '📺', '🎬', '📚', '🍕', '⚽',
];

const isImageIcon = (icon) => icon && icon.startsWith('data:image');

function FolderIconDisplay({ icon, size = 22 }) {
  if (isImageIcon(icon)) {
    return <img src={icon} alt="" className={`sidebar-folder-img sidebar-folder-img-${size}`} />;
  }
  return <span className="sidebar-folder-icon">{icon || '📁'}</span>;
}

export default function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();
  const { lock, entries, folders, addFolder, updateFolder, deleteFolder, moveEntryToFolder, reorderFolders, reorderCategories, customCategories } = useVault();
  const { theme, toggleTheme } = useTheme();

  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderIcon, setNewFolderIcon] = useState('📁');
  const [showNewIconPicker, setShowNewIconPicker] = useState(false);
  const [editingFolder, setEditingFolder] = useState(null);
  const [editName, setEditName] = useState('');
  const [editIcon, setEditIcon] = useState('📁');
  const [showEditIconPicker, setShowEditIconPicker] = useState(false);
  const [searchParams] = useSearchParams();
  const activeFolder = location.pathname === '/' ? searchParams.get('folder') : null;
  const [confirmDialog, setConfirmDialog] = useState({ open: false });
  const [dropTargetFolder, setDropTargetFolder] = useState(null);
  const [draggedFolderId, setDraggedFolderId] = useState(null);
  const [folderDragOverId, setFolderDragOverId] = useState(null);

  const handlePickImage = async (target) => {
    const pickFn = window.electronAPI?.pickImage;
    if (!pickFn) {
      // Fallback for browser dev: use file input
      return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = (e) => {
          const file = e.target.files[0];
          if (!file) return resolve(null);
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(file);
        };
        input.click();
      }).then((dataUrl) => {
        if (dataUrl) {
          if (target === 'new') { setNewFolderIcon(dataUrl); setShowNewIconPicker(false); }
          else { setEditIcon(dataUrl); setShowEditIconPicker(false); }
        }
      });
    }
    const dataUrl = await pickFn();
    if (dataUrl) {
      if (target === 'new') { setNewFolderIcon(dataUrl); setShowNewIconPicker(false); }
      else { setEditIcon(dataUrl); setShowEditIconPicker(false); }
    }
  };

  const handleCreateFolder = async () => {
    if (newFolderName.trim()) {
      await addFolder(newFolderName.trim(), newFolderIcon);
      setNewFolderName('');
      setNewFolderIcon('📁');
      setShowNewFolder(false);
      setShowNewIconPicker(false);
    }
  };

  const handleEditFolder = async (id) => {
    if (editName.trim()) {
      await updateFolder(id, editName.trim(), editIcon);
      setEditingFolder(null);
      setEditName('');
      setEditIcon('📁');
      setShowEditIconPicker(false);
    }
  };

  const handleDeleteFolder = (id, name) => {
    setConfirmDialog({
      open: true,
      title: 'מחיקת תיקייה',
      message: `למחוק את התיקייה "${name}"? הסיסמאות לא יימחקו.`,
      confirmText: 'מחק',
      danger: true,
      onConfirm: async () => {
        await deleteFolder(id);
        setConfirmDialog({ open: false });
        if (activeFolder === id) {
          navigate('/');
        }
      },
    });
  };

  const handleFolderClick = (folderId) => {
    navigate(`/?folder=${folderId}`);
  };

  const handleAllClick = () => {
    navigate('/');
  };

  const getFolderCount = (folderId) => {
    return entries.filter((e) => e.folderId === folderId).length;
  };

  // Drag-drop: entry onto folder
  const handleFolderDragOver = (e, folderId) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTargetFolder(folderId);
  };

  const handleFolderDragLeave = () => {
    setDropTargetFolder(null);
  };

  const handleFolderDrop = async (e, folderId) => {
    e.preventDefault();
    setDropTargetFolder(null);
    const entryId = e.dataTransfer.getData('text/plain');
    if (entryId) {
      await moveEntryToFolder(entryId, folderId);
    }
  };

  // Drag-drop: reorder folders
  const handleFolderDragStart = (e, folderId) => {
    setDraggedFolderId(folderId);
    e.dataTransfer.setData('folder-id', folderId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleFolderReorderDragOver = (e, folderId) => {
    e.preventDefault();
    if (draggedFolderId && draggedFolderId !== folderId) {
      setFolderDragOverId(folderId);
    }
  };

  const handleFolderReorderDrop = async (e, targetFolderId) => {
    e.preventDefault();
    e.stopPropagation();
    setFolderDragOverId(null);
    setDraggedFolderId(null);
    const sourceFolderId = e.dataTransfer.getData('folder-id');
    if (!sourceFolderId || sourceFolderId === targetFolderId) return;
    const sourceIndex = folders.findIndex((f) => f.id === sourceFolderId);
    const targetIndex = folders.findIndex((f) => f.id === targetFolderId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const newFolders = [...folders];
    const [moved] = newFolders.splice(sourceIndex, 1);
    newFolders.splice(targetIndex, 0, moved);
    await reorderFolders(newFolders);
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <KeyRound size={28} />
        <div>
          <h2>MyPassword</h2>
          <span className="sidebar-count">{entries.length} פריטים</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        <button
          className={`sidebar-item ${location.pathname === '/' && !activeFolder && !searchParams.get('favorites') ? 'active' : ''} ${dropTargetFolder === 'none' ? 'drop-target' : ''}`}
          onClick={handleAllClick}
          onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropTargetFolder('none'); }}
          onDragLeave={() => setDropTargetFolder(null)}
          onDrop={async (e) => { e.preventDefault(); setDropTargetFolder(null); const entryId = e.dataTransfer.getData('text/plain'); if (entryId) await moveEntryToFolder(entryId, null); }}
        >
          <KeyRound size={20} />
          <span>כל הסיסמאות</span>
        </button>

        <button
          className={`sidebar-item ${location.pathname === '/' && searchParams.get('favorites') === 'true' ? 'active' : ''}`}
          onClick={() => navigate('/?favorites=true')}
        >
          <Star size={20} />
          <span>מועדפים</span>
          <span className="sidebar-folder-count">{entries.filter(e => e.favorite).length}</span>
        </button>

        {/* Folders section */}
        <div className="sidebar-section-label">
          <span>תיקיות</span>
          <button className="sidebar-section-btn" onClick={() => setShowNewFolder(true)} title="תיקייה חדשה">
            <FolderPlus size={16} />
          </button>
        </div>

        {showNewFolder && (
          <div className="sidebar-new-folder-row">
            <button
              type="button"
              className="sidebar-new-folder-icon-btn"
              onClick={() => setShowNewIconPicker(!showNewIconPicker)}
              title="בחר אייקון"
            >
              {isImageIcon(newFolderIcon)
                ? <img src={newFolderIcon} alt="" className="sidebar-folder-img sidebar-folder-img-20" />
                : newFolderIcon}
            </button>
            {showNewIconPicker && (
              <div className="folder-icon-picker">
                <div className="folder-icon-picker-title">בחר אייקון</div>
                <div className="folder-icon-grid">
                  {FOLDER_ICONS.map((icon) => (
                    <button
                      key={icon}
                      type="button"
                      className={`folder-icon-option ${newFolderIcon === icon ? 'selected' : ''}`}
                      onClick={() => { setNewFolderIcon(icon); setShowNewIconPicker(false); }}
                    >
                      {icon}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="folder-icon-upload-btn"
                  onClick={() => handlePickImage('new')}
                >
                  <ImagePlus size={16} />
                  <span>העלה תמונה מהמחשב</span>
                </button>
              </div>
            )}
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateFolder();
                if (e.key === 'Escape') { setShowNewFolder(false); setShowNewIconPicker(false); }
              }}
              placeholder="שם התיקייה"
              autoFocus
              className="sidebar-input"
            />
            <button onClick={handleCreateFolder} className="sidebar-input-btn">
              <Check size={14} />
            </button>
            <button onClick={() => { setShowNewFolder(false); setShowNewIconPicker(false); }} className="sidebar-input-btn">
              <X size={14} />
            </button>
          </div>
        )}

        {folders.map((folder) => (
          <div key={folder.id} className="sidebar-folder-row">
            {editingFolder === folder.id ? (
              <div className="sidebar-new-folder-row">
                <button
                  type="button"
                  className="sidebar-new-folder-icon-btn"
                  onClick={() => setShowEditIconPicker(!showEditIconPicker)}
                  title="בחר אייקון"
                >
                  {isImageIcon(editIcon)
                    ? <img src={editIcon} alt="" className="sidebar-folder-img sidebar-folder-img-20" />
                    : editIcon}
                </button>
                {showEditIconPicker && (
                  <div className="folder-icon-picker">
                    <div className="folder-icon-picker-title">בחר אייקון</div>
                    <div className="folder-icon-grid">
                      {FOLDER_ICONS.map((icon) => (
                        <button
                          key={icon}
                          type="button"
                          className={`folder-icon-option ${editIcon === icon ? 'selected' : ''}`}
                          onClick={() => { setEditIcon(icon); setShowEditIconPicker(false); }}
                        >
                          {icon}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="folder-icon-upload-btn"
                      onClick={() => handlePickImage('edit')}
                    >
                      <ImagePlus size={16} />
                      <span>העלה תמונה מהמחשב</span>
                    </button>
                  </div>
                )}
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleEditFolder(folder.id);
                    if (e.key === 'Escape') { setEditingFolder(null); setShowEditIconPicker(false); }
                  }}
                  autoFocus
                  className="sidebar-input"
                />
                <button onClick={() => handleEditFolder(folder.id)} className="sidebar-input-btn">
                  <Check size={14} />
                </button>
                <button onClick={() => { setEditingFolder(null); setShowEditIconPicker(false); }} className="sidebar-input-btn">
                  <X size={14} />
                </button>
              </div>
            ) : (
              <button
                className={`sidebar-item ${activeFolder === folder.id ? 'active' : ''} ${dropTargetFolder === folder.id ? 'drop-target' : ''} ${folderDragOverId === folder.id ? 'folder-drag-over' : ''}`}
                onClick={() => handleFolderClick(folder.id)}
                onDragOver={(e) => { handleFolderDragOver(e, folder.id); handleFolderReorderDragOver(e, folder.id); }}
                onDragLeave={handleFolderDragLeave}
                onDrop={(e) => {
                  if (e.dataTransfer.getData('folder-id')) {
                    handleFolderReorderDrop(e, folder.id);
                  } else {
                    handleFolderDrop(e, folder.id);
                  }
                }}
                draggable
                onDragStart={(e) => handleFolderDragStart(e, folder.id)}
                onDragEnd={() => { setDraggedFolderId(null); setFolderDragOverId(null); }}
              >
                <FolderIconDisplay icon={folder.icon} size={20} />
                <span className="sidebar-folder-name">{folder.name}</span>
                <span className="sidebar-folder-count">{getFolderCount(folder.id)}</span>
                <div className="sidebar-folder-actions" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => { setEditingFolder(folder.id); setEditName(folder.name); setEditIcon(folder.icon || '📁'); }}>
                    <Pencil size={12} />
                  </button>
                  <button onClick={() => handleDeleteFolder(folder.id, folder.name)}>
                    <Trash2 size={12} />
                  </button>
                </div>
              </button>
            )}
          </div>
        ))}

        <div className="sidebar-divider" />

        <button
          className={`sidebar-item ${location.pathname === '/add' ? 'active' : ''}`}
          onClick={() => navigate('/add')}
        >
          <Plus size={20} />
          <span>הוסף סיסמה</span>
        </button>

        <button
          className={`sidebar-item ${location.pathname === '/generator' ? 'active' : ''}`}
          onClick={() => navigate('/generator')}
        >
          <Shuffle size={20} />
          <span>מחולל סיסמאות</span>
        </button>

        <button
          className={`sidebar-item ${location.pathname === '/security' ? 'active' : ''}`}
          onClick={() => navigate('/security')}
        >
          <ShieldCheck size={20} />
          <span>דשבורד אבטחה</span>
        </button>

        <button
          className={`sidebar-item ${location.pathname === '/change-password' ? 'active' : ''}`}
          onClick={() => navigate('/change-password')}
        >
          <Shield size={20} />
          <span>שנה סיסמה ראשית</span>
        </button>
      </nav>

      <div className="sidebar-footer">
        <button className="sidebar-item theme-btn" onClick={toggleTheme}>
          {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
          <span>{theme === 'dark' ? 'מצב בהיר' : 'מצב כהה'}</span>
        </button>
        <button className="sidebar-item lock-btn" onClick={lock}>
          <Lock size={20} />
          <span>נעל כספת</span>
        </button>
      </div>

      <ConfirmDialog
        open={confirmDialog.open}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText={confirmDialog.confirmText}
        danger={confirmDialog.danger}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog({ open: false })}
      />
    </aside>
  );
}
