import React, { useState } from 'react';
import { useVault } from '../context/VaultContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import ConfirmDialog from '../components/ConfirmDialog';
import {
  Search,
  Eye,
  EyeOff,
  Copy,
  Pencil,
  Trash2,
  Globe,
  User,
  KeyRound,
  ExternalLink,
  FolderOpen,
  Plus,
  Code2,
  Star,
  History,
  ChevronDown,
  ChevronUp,
  X,
  Check,
  AlertTriangle,
  Key,
  GripVertical,
} from 'lucide-react';

const BASE_CATEGORIES = {
  all: 'הכל',
};

const DEFAULT_CATEGORIES = [
  { key: 'website', label: 'אתרים' },
  { key: 'app', label: 'אפליקציות' },
  { key: 'email', label: 'אימייל' },
  { key: 'finance', label: 'פיננסי' },
  { key: 'api', label: 'API' },
  { key: 'other', label: 'אחר' },
];

const CATEGORY_ICONS = {
  website: <Globe size={20} />,
  app: <KeyRound size={20} />,
  email: <User size={20} />,
  finance: <KeyRound size={20} />,
  api: <Code2 size={20} />,
  other: <KeyRound size={20} />,
};

export default function VaultList() {
  const { entries, deleteEntry, folders, customCategories, toggleFavorite, addCustomCategory, deleteCustomCategory, moveEntryToFolder } = useVault();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const activeFolderId = searchParams.get('folder');
  const showFavorites = searchParams.get('favorites') === 'true';
  const activeFolder = folders.find((f) => f.id === activeFolderId);

  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [visiblePasswords, setVisiblePasswords] = useState({});
  const [copiedId, setCopiedId] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState({ open: false });
  const [expandedHistory, setExpandedHistory] = useState({});
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [visibleCustomFields, setVisibleCustomFields] = useState({});
  const [draggedEntryId, setDraggedEntryId] = useState(null);

  const PASSWORD_AGE_WARNING_DAYS = 90;

  const getPasswordAgeDays = (entry) => {
    const lastChanged = entry.updatedAt || entry.createdAt;
    if (!lastChanged) return 0;
    return Math.floor((Date.now() - lastChanged) / (1000 * 60 * 60 * 24));
  };

  const isPasswordOld = (entry) => {
    return entry.password && getPasswordAgeDays(entry) >= PASSWORD_AGE_WARNING_DAYS;
  };

  const filtered = entries.filter((entry) => {
    const matchSearch =
      entry.title?.toLowerCase().includes(search.toLowerCase()) ||
      entry.username?.toLowerCase().includes(search.toLowerCase()) ||
      entry.url?.toLowerCase().includes(search.toLowerCase());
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

  const togglePassword = (id) => {
    setVisiblePasswords((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const copyToClipboard = async (text, id) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDelete = (id, title) => {
    setConfirmDialog({
      open: true,
      title: 'מחיקת סיסמה',
      message: `האם למחוק את "${title}"?`,
      confirmText: 'מחק',
      danger: true,
      onConfirm: async () => {
        await deleteEntry(id);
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
        {(customCategories.length > 0 ? customCategories : DEFAULT_CATEGORIES).map((cat) => (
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
          {filtered.map((entry, index) => (
            <div
              key={entry.id}
              className={`vault-card card-enter card-delay-${Math.min(index, 9)} ${draggedEntryId === entry.id ? 'dragging' : ''}`}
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
                    onClick={() => toggleFavorite(entry.id)}
                    title={entry.favorite ? 'הסר ממועדפים' : 'הוסף למועדפים'}
                    className={entry.favorite ? 'favorite-active' : ''}
                  >
                    <Star size={16} fill={entry.favorite ? '#f59e0b' : 'none'} stroke={entry.favorite ? '#f59e0b' : 'currentColor'} />
                  </button>
                  <button onClick={() => navigate(`/edit/${entry.id}`)} title="ערוך">
                    <Pencil size={16} />
                  </button>
                  <button onClick={() => handleDelete(entry.id, entry.title)} title="מחק">
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>

              <div className="vault-card-body">
                {entry.username && (
                  <div className="vault-field">
                    <label>
                      <User size={14} /> שם משתמש
                    </label>
                    <div className="vault-field-value">
                      <span>{entry.username}</span>
                      <button
                        onClick={() => copyToClipboard(entry.username, `user-${entry.id}`)}
                        title="העתק"
                      >
                        <Copy size={14} />
                        {copiedId === `user-${entry.id}` && <span className="copied-badge">הועתק!</span>}
                      </button>
                    </div>
                  </div>
                )}

                {entry.password && (
                  <div className="vault-field">
                    <label>
                      <KeyRound size={14} /> סיסמה
                      {isPasswordOld(entry) && (
                        <span className="password-age-label">
                          ({getPasswordAgeDays(entry)} ימים)
                        </span>
                      )}
                    </label>
                    <div className="vault-field-value">
                      <span className={visiblePasswords[entry.id] ? '' : 'password-hidden'}>
                        {visiblePasswords[entry.id] ? entry.password : '••••••••••'}
                      </span>
                      <div className="vault-field-actions">
                        <button onClick={() => togglePassword(entry.id)}>
                          {visiblePasswords[entry.id] ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                        <button
                          onClick={() => copyToClipboard(entry.password, `pass-${entry.id}`)}
                          title="העתק"
                        >
                          <Copy size={14} />
                          {copiedId === `pass-${entry.id}` && <span className="copied-badge">הועתק!</span>}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {entry.customFields && entry.customFields.length > 0 && (
                  <div className="custom-fields-display">
                    {entry.customFields.map((cf, i) => (
                      <div key={i} className="vault-field">
                        <label>
                          <Key size={14} /> {cf.label || (cf.type === 'api' ? 'API Key' : 'שדה מותאם')}
                        </label>
                        <div className="vault-field-value">
                          <span className={(cf.type === 'secret' || cf.type === 'api') && !visibleCustomFields[`${entry.id}-${i}`] ? 'password-hidden' : ''}>
                            {(cf.type === 'secret' || cf.type === 'api') && !visibleCustomFields[`${entry.id}-${i}`]
                              ? '••••••••••'
                              : cf.value}
                          </span>
                          <div className="vault-field-actions">
                            {(cf.type === 'secret' || cf.type === 'api') && (
                              <button onClick={() => setVisibleCustomFields((prev) => ({ ...prev, [`${entry.id}-${i}`]: !prev[`${entry.id}-${i}`] }))}>
                                {visibleCustomFields[`${entry.id}-${i}`] ? <EyeOff size={14} /> : <Eye size={14} />}
                              </button>
                            )}
                            <button
                              onClick={() => copyToClipboard(cf.value, `cf-${entry.id}-${i}`)}
                              title="העתק"
                            >
                              <Copy size={14} />
                              {copiedId === `cf-${entry.id}-${i}` && <span className="copied-badge">הועתק!</span>}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {entry.passwordHistory && entry.passwordHistory.length > 0 && (
                  <div className="password-history-section">
                    <button
                      className="password-history-toggle"
                      onClick={() => setExpandedHistory((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))}
                    >
                      <History size={14} />
                      <span>היסטוריית סיסמאות ({entry.passwordHistory.length})</span>
                      {expandedHistory[entry.id] ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                    {expandedHistory[entry.id] && (
                      <div className="password-history-list">
                        {entry.passwordHistory.map((ph, i) => (
                          <div key={i} className="password-history-item">
                            <span className="password-history-date">
                              {new Date(ph.changedAt).toLocaleDateString('he-IL')}
                            </span>
                            <span className="password-history-pw">{'••••••••'}</span>
                            <button
                              onClick={() => copyToClipboard(ph.password, `hist-${entry.id}-${i}`)}
                              title="העתק"
                            >
                              <Copy size={12} />
                              {copiedId === `hist-${entry.id}-${i}` && <span className="copied-badge">הועתק!</span>}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {entry.url && (
                  <a
                    href={entry.url.startsWith('http') ? entry.url : `https://${entry.url}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="vault-link"
                  >
                    <ExternalLink size={14} /> פתח אתר
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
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
