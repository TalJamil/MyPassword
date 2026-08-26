import React, { useState } from 'react';
import { useVault } from '../context/VaultContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import ConfirmDialog from '../components/ConfirmDialog';
import EntryDetail from '../components/EntryDetail';
import { safeExternalUrl } from '../utils/url';
import { toFieldList, fieldLabel, isSecretKind } from '../utils/entryFields';
import {
  Search,
  Pencil,
  Trash2,
  Globe,
  User,
  KeyRound,
  ExternalLink,
  Plus,
  Code2,
  Star,
  X,
  Check,
  AlertTriangle,
  Paperclip,
  List,
} from 'lucide-react';

const CATEGORY_ICONS = {
  website: <Globe size={20} />,
  app: <KeyRound size={20} />,
  email: <User size={20} />,
  finance: <KeyRound size={20} />,
  api: <Code2 size={20} />,
  other: <KeyRound size={20} />,
};

export default function VaultList() {
  const { entries, deleteEntry, folders, customCategories, toggleFavorite, addCustomCategory, deleteCustomCategory } = useVault();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const activeFolderId = searchParams.get('folder');
  const showFavorites = searchParams.get('favorites') === 'true';
  const activeFolder = folders.find((f) => f.id === activeFolderId);

  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [confirmDialog, setConfirmDialog] = useState({ open: false });
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [draggedEntryId, setDraggedEntryId] = useState(null);
  const [openEntryId, setOpenEntryId] = useState(null);

  const PASSWORD_AGE_WARNING_DAYS = 90;

  const getPasswordAgeDays = (entry) => {
    const lastChanged = entry.updatedAt || entry.createdAt;
    if (!lastChanged) return 0;
    return Math.floor((Date.now() - lastChanged) / (1000 * 60 * 60 * 24));
  };

  const isPasswordOld = (entry) => {
    return entry.password && getPasswordAgeDays(entry) >= PASSWORD_AGE_WARNING_DAYS;
  };

  // No hardcoded fallback: the chips are exactly what the vault stores. A vault
  // with no category list is seeded on unlock instead, because falling back to a
  // constant here made deleting a category impossible — the list on screen never
  // came from the vault, so removing an item from it changed nothing.
  const allCategories = customCategories;

  // An entry can now carry any number of fields, so searching only the three
  // legacy columns would miss the second email address the user just added.
  // Secret values stay out of the haystack — matching a password by typing it is
  // not something anyone asks for, and it would surface entries for a substring
  // of their own secret.
  const searchHaystack = (entry) => {
    const parts = [entry.title, entry.username, entry.url];
    for (const field of toFieldList(entry)) {
      parts.push(fieldLabel(field));
      if (!isSecretKind(field.kind)) parts.push(field.value);
    }
    for (const attachment of entry.attachments ?? []) parts.push(attachment.name);
    return parts.filter(Boolean).join(' ').toLowerCase();
  };

  const filtered = entries.filter((entry) => {
    const matchSearch = !search || searchHaystack(entry).includes(search.toLowerCase());
    const matchCategory = activeCategory === 'all' || entry.category === activeCategory;
    const matchFolder = activeFolderId ? entry.folderId === activeFolderId : true;
    const matchFavorites = showFavorites ? entry.favorite : true;
    return matchSearch && matchCategory && matchFolder && matchFavorites;
  }).sort((a, b) => {
    // Favorites first
    if (a.favorite && !b.favorite) return -1;
    if (!a.favorite && b.favorite) return 1;
    return 0;
  });

  const openEntry = entries.find((e) => e.id === openEntryId) ?? null;
  const categoryLabelOf = (entry) => allCategories.find((c) => c.key === entry?.category)?.label ?? '';
  const folderNameOf = (entry) => folders.find((f) => f.id === entry?.folderId)?.name ?? '';

  const handleDelete = (id, title) => {
    setConfirmDialog({
      open: true,
      title: 'מחיקת כרטיסייה',
      message: `האם למחוק את "${title}"?`,
      confirmText: 'מחק',
      danger: true,
      onConfirm: async () => {
        await deleteEntry(id);
        setOpenEntryId((current) => (current === id ? null : current));
        setConfirmDialog({ open: false });
      },
    });
  };

  return (
    <div className="vault-page page-enter">
      <div className="vault-header">
        <h1>
          {showFavorites ? (
            <span className="vault-header-folder">
              <Star size={22} className="star-icon-gold" />
              מועדפים
            </span>
          ) : activeFolder ? (
            <span className="vault-header-folder">
              {activeFolder.icon && activeFolder.icon.startsWith('data:image')
                ? <img src={activeFolder.icon} alt="" className="vault-header-folder-img" />
                : <span className="vault-header-folder-icon">{activeFolder.icon || '📁'}</span>
              }
              {activeFolder.name}
            </span>
          ) : (
            'הסיסמאות שלי'
          )}
        </h1>
        <div className="vault-header-actions">
          <button
            className="btn btn-primary"
            onClick={() => navigate(activeFolderId ? `/add?folder=${activeFolderId}` : '/add')}
          >
            <Plus size={18} />
            הוסף סיסמה
          </button>
        </div>
        <div className="search-box">
          <Search size={18} />
          <input
            type="text"
            placeholder="חפש סיסמה..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input"
          />
        </div>
      </div>

      <div className="category-tabs">
        <button
          className={`category-chip ${activeCategory === 'all' ? 'active' : ''}`}
          onClick={() => setActiveCategory('all')}
        >
          הכל
        </button>
        {allCategories.map((cat) => (
          <div key={cat.key} className="category-chip-wrapper">
            <button
              className={`category-chip ${activeCategory === cat.key ? 'active' : ''}`}
              onClick={() => setActiveCategory(cat.key)}
            >
              {cat.label}
            </button>
            <button
              className="category-chip-delete"
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDialog({
                  open: true,
                  title: 'מחיקת קטגוריה',
                  message: `למחוק את הקטגוריה "${cat.label}"? הערכים לא יימחקו.`,
                  confirmText: 'מחק',
                  danger: true,
                  onConfirm: async () => {
                    await deleteCustomCategory(cat.key);
                    if (activeCategory === cat.key) setActiveCategory('all');
                    setConfirmDialog({ open: false });
                  },
                });
              }}
              title="מחק קטגוריה"
            >
              <X size={10} />
            </button>
          </div>
        ))}
        {showAddCategory ? (
          <div className="category-chip-add-row">
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newCategoryName.trim()) {
                  addCustomCategory(newCategoryName.trim());
                  setNewCategoryName('');
                  setShowAddCategory(false);
                }
                if (e.key === 'Escape') {
                  setNewCategoryName('');
                  setShowAddCategory(false);
                }
              }}
              placeholder="שם קטגוריה..."
              autoFocus
              className="category-chip-input"
            />
            <button
              className="category-chip-input-btn confirm"
              onClick={() => {
                if (newCategoryName.trim()) {
                  addCustomCategory(newCategoryName.trim());
                  setNewCategoryName('');
                  setShowAddCategory(false);
                }
              }}
            >
              <Check size={14} />
            </button>
            <button
              className="category-chip-input-btn"
              onClick={() => { setNewCategoryName(''); setShowAddCategory(false); }}
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <button
            className="category-chip category-chip-add"
            onClick={() => setShowAddCategory(true)}
            title="הוסף קטגוריה"
          >
            <Plus size={14} />
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <KeyRound size={48} />
          <h3>{search ? 'לא נמצאו תוצאות' : activeFolder ? 'התיקייה ריקה' : 'הכספת ריקה'}</h3>
          <p>{search ? 'נסה חיפוש אחר' : 'לחץ על "הוסף סיסמה" כדי להתחיל'}</p>
          {!search && (
            <button
              className="btn btn-primary empty-state-btn"
              onClick={() => navigate(activeFolderId ? `/add?folder=${activeFolderId}` : '/add')}
            >
              <Plus size={18} />
              הוסף סיסמה
            </button>
          )}
        </div>
      ) : (
        <div className="vault-grid">
          {filtered.map((entry, index) => {
            const fields = toFieldList(entry);
            const attachmentCount = (entry.attachments ?? []).length;
            const link = safeExternalUrl(entry.url);

            // The card is a summary that opens the entry; the values themselves
            // (and copying them) live in the detail view. Anything clickable
            // inside it has to stop the click here, or the quick actions would
            // also pop the dialog open behind them.
            return (
              <div
                key={entry.id}
                role="button"
                tabIndex={0}
                className={`vault-card vault-card-openable card-enter card-delay-${Math.min(index, 9)} ${draggedEntryId === entry.id ? 'dragging' : ''}`}
                onClick={() => setOpenEntryId(entry.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setOpenEntryId(entry.id);
                  }
                }}
                draggable
                onDragStart={(e) => {
                  setDraggedEntryId(entry.id);
                  e.dataTransfer.setData('text/plain', entry.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => setDraggedEntryId(null)}
              >
                <div className="vault-card-header">
                  <div className="vault-card-icon">
                    {entry.icon
                      ? <img src={entry.icon} alt="" className="vault-card-custom-icon" />
                      : (CATEGORY_ICONS[entry.category] || <KeyRound size={20} />)
                    }
                  </div>
                  <div className="vault-card-info">
                    <h3>
                      {entry.title}
                      {isPasswordOld(entry) && (
                        <span className="password-age-badge" title={`הסיסמה לא שונתה ${getPasswordAgeDays(entry)} ימים`}>
                          <AlertTriangle size={13} />
                        </span>
                      )}
                    </h3>
                    {entry.url && (
                      <span className="vault-card-url">
                        <Globe size={12} />
                        {entry.url}
                      </span>
                    )}
                  </div>
                  <div className="vault-card-actions">
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleFavorite(entry.id); }}
                      title={entry.favorite ? 'הסר ממועדפים' : 'הוסף למועדפים'}
                      className={entry.favorite ? 'favorite-active' : ''}
                    >
                      <Star size={16} fill={entry.favorite ? '#f59e0b' : 'none'} stroke={entry.favorite ? '#f59e0b' : 'currentColor'} />
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); navigate(`/edit/${entry.id}`); }} title="ערוך">
                      <Pencil size={16} />
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); handleDelete(entry.id, entry.title); }} title="מחק">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>

                <div className="vault-card-body">
                  {entry.username && (
                    <span className="vault-card-summary-line">
                      <User size={13} /> {entry.username}
                    </span>
                  )}
                  <div className="vault-card-chips">
                    {fields.length > 0 && (
                      <span className="vault-card-chip">
                        <List size={12} /> {fields.length} שדות
                      </span>
                    )}
                    {attachmentCount > 0 && (
                      <span className="vault-card-chip">
                        <Paperclip size={12} /> {attachmentCount} קבצים
                      </span>
                    )}
                    {isPasswordOld(entry) && (
                      <span className="vault-card-chip vault-card-chip-warn">
                        <AlertTriangle size={12} /> {getPasswordAgeDays(entry)} ימים
                      </span>
                    )}
                  </div>

                  {link && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="vault-link"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <ExternalLink size={14} /> פתח אתר
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {openEntry && (
        <EntryDetail
          entry={openEntry}
          categoryLabel={categoryLabelOf(openEntry)}
          folderName={folderNameOf(openEntry)}
          locked={confirmDialog.open}
          onClose={() => setOpenEntryId(null)}
          onEdit={(id) => navigate(`/edit/${id}`)}
          onDelete={(e) => handleDelete(e.id, e.title)}
          onToggleFavorite={toggleFavorite}
        />
      )}

      <ConfirmDialog
        open={confirmDialog.open}
        title={confirmDialog.title}
        message={confirmDialog.message}
        confirmText={confirmDialog.confirmText}
        danger={confirmDialog.danger}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog({ open: false })}
      />
    </div>
  );
}
