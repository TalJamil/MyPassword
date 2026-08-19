import React from 'react';
import RecoveryKeyCard from '../components/RecoveryKeyCard';

export default function VaultUpgraded({ recoveryKey, onContinue }) {
  return (
    <div className="auth-screen">
      <RecoveryKeyCard
        recoveryKey={recoveryKey}
        title="הכספת שודרגה לאבטחה חדשה"
        description="שיטת ההצפנה של הכספת שודרגה לגרסה חזקה יותר. כחלק מהשדרוג נוצר מפתח שחזור חדש — הישן אינו בתוקף. שמור את החדש כקובץ PDF."
        doneLabel="המשך לכספת"
        onDone={onContinue}
      />
    </div>
  );
}
