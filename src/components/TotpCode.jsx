import React, { useEffect, useMemo, useState } from 'react';
import { parseTotp, generateTotp, totpStep, totpSecondsLeft, formatTotp } from '../utils/totp';

// The live code for a stored 2FA key, with the seconds it has left.
// Renders nothing for an unusable key; callers show the reason themselves.
export default function TotpCode({ value }) {
  const config = useMemo(() => parseTotp(value), [value]);
  const [now, setNow] = useState(() => Date.now());
  const [current, setCurrent] = useState(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  const step = config.error ? null : totpStep(config, now);

  useEffect(() => {
    if (config.error) return undefined;
    let cancelled = false;
    generateTotp(config, step * config.period * 1000).then((code) => {
      if (!cancelled) setCurrent({ config, step, code });
    });
    return () => { cancelled = true; };
  }, [config, step]);

  if (config.error) return null;

  // Never show a code belonging to a previous step or a previous key.
  const fresh = current?.config === config && current.step === step;
  const left = totpSecondsLeft(config, now);

  return (
    <span className="totp">
      <span className="totp-code">{fresh ? formatTotp(current.code) : '••• •••'}</span>
      <span className={`totp-time${left <= 5 ? ' totp-time-low' : ''}`} title="זמן עד שהקוד מתחלף">
        {left} שנ׳
      </span>
    </span>
  );
}
