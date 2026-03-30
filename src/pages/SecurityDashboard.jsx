import React, { useMemo, useState } from 'react';
import { useVault } from '../context/VaultContext';
import { useNavigate } from 'react-router-dom';
import { getPasswordStrength } from '../utils/passwordGenerator';
import {
  Shield,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  Copy,
  Key,
  Clock,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Pencil,
  Eye,
  EyeOff,
} from 'lucide-react';

const PASSWORD_AGE_WARNING_DAYS = 90;

export default function SecurityDashboard() {
  const { entries } = useVault();
  const navigate = useNavigate();
  const [expandedSection, setExpandedSection] = useState(null);
  const [visiblePasswords, setVisiblePasswords] = useState({});

  const analysis = useMemo(() => {
    const withPasswords = entries.filter((e) => e.password);

    // Weak passwords
    const weak = withPasswords.filter((e) => {
      const s = getPasswordStrength(e.password);
      return s.score <= 2;
    });

    // Duplicate passwords
    const passwordMap = {};
    withPasswords.forEach((e) => {
      if (!passwordMap[e.password]) passwordMap[e.password] = [];
      passwordMap[e.password].push(e);
    });
    const duplicateGroups = Object.values(passwordMap).filter((g) => g.length > 1);
    const duplicates = duplicateGroups.flat();

    // Old passwords (>90 days)
    const old = withPasswords.filter((e) => {
      const lastChanged = e.updatedAt || e.createdAt;
      if (!lastChanged) return false;
      const days = Math.floor((Date.now() - lastChanged) / (1000 * 60 * 60 * 24));
      return days >= PASSWORD_AGE_WARNING_DAYS;
    });

    // Calculate overall score (0-100)
    const total = withPasswords.length;
    if (total === 0) return { score: 100, weak: [], duplicates: [], duplicateGroups: [], old: [], total: 0 };

    const weakPenalty = (weak.length / total) * 35;
    const dupPenalty = (duplicates.length / total) * 35;
    const oldPenalty = (old.length / total) * 30;
    const score = Math.max(0, Math.round(100 - weakPenalty - dupPenalty - oldPenalty));

    return { score, weak, duplicates, duplicateGroups, old, total };
  }, [entries]);

  const getScoreColor = (score) => {
    if (score >= 80) return '#22c55e';
    if (score >= 50) return '#f59e0b';
    return '#ef4444';
  };

  const getScoreLabel = (score) => {
    if (score >= 80) return 'מצוין';
    if (score >= 60) return 'טוב';
    if (score >= 40) return 'בינוני';
    return 'חלש';
  };

  const getScoreIcon = (score) => {
    if (score >= 80) return <ShieldCheck size={48} />;
    if (score >= 50) return <Shield size={48} />;
    return <ShieldAlert size={48} />;
  };

  const toggleSection = (section) => {
    setExpandedSection((prev) => prev === section ? null : section);
  };

  const getAgeDays = (entry) => {
    const lastChanged = entry.updatedAt || entry.createdAt;
    if (!lastChanged) return 0;
    return Math.floor((Date.now() - lastChanged) / (1000 * 60 * 60 * 24));
  };

  const scoreColor = getScoreColor(analysis.score);
  const circumference = 2 * Math.PI * 54;
  const strokeDashoffset = circumference - (analysis.score / 100) * circumference;

  return (
    <div className="security-page page-enter">
      <div className="page-header">
        <button className="btn btn-ghost" onClick={() => navigate('/')}>
          <ArrowRight size={18} />
          חזרה
        </button>
        <h1>דשבורד אבטחה</h1>
      </div>

      <div className="security-overview">
        <div className="security-score-card">
          <div className="security-score-ring">
            <svg viewBox="0 0 120 120" className="score-svg">
              <circle
                cx="60" cy="60" r="54"
                fill="none"
                stroke="var(--border)"
                strokeWidth="8"
              />
              <circle
                cx="60" cy="60" r="54"
                fill="none"
                stroke={scoreColor}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                transform="rotate(-90 60 60)"
                className="score-circle-animated"
              />
            </svg>
            <div className="security-score-value">
              <span className="score-number">{analysis.score}</span>
              <span className="score-label">{getScoreLabel(analysis.score)}</span>
            </div>
          </div>
          <div className="security-score-icon" style={{ '--score-color': scoreColor }}>
            {getScoreIcon(analysis.score)}
          </div>
          <p className="security-score-desc">
            {analysis.total === 0
              ? 'אין סיסמאות בכספת'
              : `${analysis.total} סיסמאות נבדקו`
            }
          </p>
        </div>

        <div className="security-stats">
          <button
            className={`security-stat-card ${analysis.weak.length > 0 ? 'warn' : 'ok'} ${expandedSection === 'weak' ? 'expanded' : ''}`}
            onClick={() => toggleSection('weak')}
          >
            <div className="security-stat-header">
              <div className="security-stat-icon">
                <ShieldAlert size={22} />
              </div>
              <div className="security-stat-text">
                <span className="security-stat-count">{analysis.weak.length}</span>
                <span className="security-stat-label">סיסמאות חלשות</span>
              </div>
              {analysis.weak.length > 0 && (
                expandedSection === 'weak' ? <ChevronUp size={18} /> : <ChevronDown size={18} />
              )}
            </div>
          </button>

          <button
            className={`security-stat-card ${analysis.duplicates.length > 0 ? 'warn' : 'ok'} ${expandedSection === 'duplicates' ? 'expanded' : ''}`}
            onClick={() => toggleSection('duplicates')}
          >
            <div className="security-stat-header">
              <div className="security-stat-icon">
                <Copy size={22} />
              </div>
              <div className="security-stat-text">
                <span className="security-stat-count">{analysis.duplicateGroups.length}</span>
                <span className="security-stat-label">סיסמאות כפולות</span>
              </div>
              {analysis.duplicates.length > 0 && (
                expandedSection === 'duplicates' ? <ChevronUp size={18} /> : <ChevronDown size={18} />
              )}
            </div>
          </button>

          <button
            className={`security-stat-card ${analysis.old.length > 0 ? 'warn' : 'ok'} ${expandedSection === 'old' ? 'expanded' : ''}`}
            onClick={() => toggleSection('old')}
          >
            <div className="security-stat-header">
              <div className="security-stat-icon">
                <Clock size={22} />
              </div>
              <div className="security-stat-text">
                <span className="security-stat-count">{analysis.old.length}</span>
                <span className="security-stat-label">סיסמאות ישנות ({PASSWORD_AGE_WARNING_DAYS}+ ימים)</span>
              </div>
              {analysis.old.length > 0 && (
                expandedSection === 'old' ? <ChevronUp size={18} /> : <ChevronDown size={18} />
              )}
            </div>
          </button>
        </div>
      </div>

      {expandedSection === 'weak' && analysis.weak.length > 0 && (
        <div className="security-detail-list">
          <h3>סיסמאות חלשות</h3>
          <p className="security-detail-desc">סיסמאות אלו אינן חזקות מספיק. מומלץ לשנות אותן.</p>
          {analysis.weak.map((entry) => {
            const s = getPasswordStrength(entry.password);
            return (
              <div key={entry.id} className="security-detail-item">
                <div className="security-detail-info">
                  <span className="security-detail-title">{entry.title}</span>
                  <div className="security-detail-meta">
                    <span className="security-detail-strength" style={{ '--strength-item-color': s.color }}>{s.label}</span>
                    <div className="security-detail-pw">
                      <span className={visiblePasswords[entry.id] ? '' : 'password-hidden'}>
                        {visiblePasswords[entry.id] ? entry.password : '••••••••'}
                      </span>
                      <button className="security-detail-btn" onClick={() => setVisiblePasswords(p => ({ ...p, [entry.id]: !p[entry.id] }))}>
                        {visiblePasswords[entry.id] ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                  </div>
                </div>
                <button className="btn btn-ghost btn-ghost-sm" onClick={() => navigate(`/edit/${entry.id}`)}>
                  <Pencil size={14} /> שנה
                </button>
              </div>
            );
          })}
        </div>
      )}

      {expandedSection === 'duplicates' && analysis.duplicateGroups.length > 0 && (
        <div className="security-detail-list">
          <h3>סיסמאות כפולות</h3>
          <p className="security-detail-desc">הערכים הבאים חולקים את אותה סיסמה. זה מסוכן — אם אחד נפרץ, כולם בסכנה.</p>
          {analysis.duplicateGroups.map((group, gi) => (
            <div key={gi} className="security-duplicate-group">
              <div className="security-duplicate-header">
                <AlertTriangle size={14} className="text-warn" />
                <span>{group.length} ערכים עם אותה סיסמה</span>
              </div>
              {group.map((entry) => (
                <div key={entry.id} className="security-detail-item">
                  <div className="security-detail-info">
                    <span className="security-detail-title">{entry.title}</span>
                    <span className="security-detail-subtitle">{entry.username}</span>
                  </div>
                  <button className="btn btn-ghost btn-ghost-sm" onClick={() => navigate(`/edit/${entry.id}`)}>
                    <Pencil size={14} /> שנה
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {expandedSection === 'old' && analysis.old.length > 0 && (
        <div className="security-detail-list">
          <h3>סיסמאות ישנות</h3>
          <p className="security-detail-desc">סיסמאות אלו לא שונו מעל {PASSWORD_AGE_WARNING_DAYS} ימים. מומלץ לרענן אותן.</p>
          {analysis.old.map((entry) => (
            <div key={entry.id} className="security-detail-item">
              <div className="security-detail-info">
                <span className="security-detail-title">{entry.title}</span>
                <span className="security-detail-subtitle">
                  <Clock size={12} /> {getAgeDays(entry)} ימים
                </span>
              </div>
              <button className="btn btn-ghost btn-ghost-sm" onClick={() => navigate(`/edit/${entry.id}`)}>
                <Pencil size={14} /> שנה
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
