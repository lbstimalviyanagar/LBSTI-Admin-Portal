import React, { useState, useMemo, useRef } from 'react';
import { ORG } from '../utils/helpers';
import api from '../services/api';
import Icon from './Icons';

const REMEMBER_KEY = 'lbsti_remembered_login_id';

export const DAILY_MOTIVATION_MESSAGES = [
  'Every follow-up you make today is a student whose future changes tomorrow.',
  "One admission today can change a family's story. Make that call.",
  'Small discipline every day builds a big institute.',
  'Your students are counting on you. Start strong today.',
  "A quick reply to an enquiry can become tomorrow's admission.",
  'Great institutes are built one honest day of work at a time.',
  'Attendance marked, fees followed up, students guided. That is the job.',
  "Today's effort is tomorrow's result. Let's begin.",
  'A student who feels guided never feels lost.',
  'One pending follow-up cleared is one step closer to your target.',
  'Teach with patience. Counsel with honesty. Work with pride.',
  'The best marketing is a student who trusts you.',
  "Do today's work today. Tomorrow has its own list.",
  'Every batch you run well brings the next batch on its own.',
  'A polite call at the right time is worth a hundred messages.',
  "Your consistency is the institute's reputation.",
  'Help one student properly today. That is a good day.',
  'Targets are reached by daily action, not monthly pressure.',
  'Keep records clean today, and tomorrow becomes easy.',
  'A happy student is the strongest advertisement.',
  'Start with the hardest task. The day will feel lighter.',
  'Every enquiry deserves a timely and respectful response.',
  'Skill grows with practice. So does an institute.',
  'Be the reason a student believes in their own future.',
  'Finish what you start today, and note what remains.',
  'Good teaching changes marks. Great guidance changes lives.',
  'One extra effort today can save ten problems tomorrow.',
  'Stay calm, stay organised, stay ahead.',
  'The institute grows when every member grows.',
  'Make today count. Your future students are watching your work.'
];

export function getDailyMotivationMessage(dateObj = new Date()) {
  let day = dateObj.getDate();
  try {
    const parts = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric'
    }).formatToParts(dateObj);
    const dayPart = parts.find((p) => p.type === 'day');
    if (dayPart) {
      const parsed = parseInt(dayPart.value, 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 31) day = parsed;
    }
  } catch {
    // fallback to local calendar day
  }
  const index = (day - 1) % DAILY_MOTIVATION_MESSAGES.length;
  return DAILY_MOTIVATION_MESSAGES[index];
}

function getRememberedId() {
  try {
    return window.localStorage.getItem(REMEMBER_KEY) || '';
  } catch {
    return '';
  }
}

export default function Login({ onLoginSuccess }) {
  const [username, setUsername] = useState(() => getRememberedId());
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => Boolean(getRememberedId()));
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [showForgotInfo, setShowForgotInfo] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const submittingRef = useRef(false);

  const dailyMessage = useMemo(() => getDailyMotivationMessage(), []);

  const handlePasswordKeyEvent = (e) => {
    if (e && typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current || loading) return;

    const u = username.trim();
    const p = password;
    if (!u || !p) {
      setError('Invalid email/mobile or password. Please try again.');
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    setError('');
    setShowForgotInfo(false);

    try {
      const res = await api.login(u, p);
      if (res && res.user) {
        try {
          if (rememberMe) {
            window.localStorage.setItem(REMEMBER_KEY, u);
          } else {
            window.localStorage.removeItem(REMEMBER_KEY);
          }
        } catch {
          // ignore storage quota errors
        }
        onLoginSuccess(res.user);
      } else {
        setError('Invalid email/mobile or password. Please try again.');
      }
    } catch (err) {
      const status = Number(err?.status || 0);
      const rawMsg = String(err?.message || '').toLowerCase();
      const looksTechnical = /sqlstate|exception|fatal|stack|traceback|pdo|unknown column|syntax error|select |insert |update /.test(rawMsg);
      const isNetworkFailure = !looksTechnical && (rawMsg.includes('unable to connect') || rawMsg.includes('failed to fetch') || rawMsg.includes('timed out') || rawMsg.includes('networkerror'));
      if (isNetworkFailure && status === 0) {
        setError('Unable to reach the server. Please check your internet connection and try again.');
      } else {
        setError('Invalid email/mobile or password. Please try again.');
      }
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  return (
    <div className="login">
      <div className="login-card">
        <div className="login-hero">
          <div className="login-brandrow">
            <div className="login-logo-badge">
              {ORG.logoUrl && !logoFailed ? (
                <img
                  src={ORG.logoUrl}
                  alt="LBSTIMN Logo"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <span>{ORG.initials}</span>
              )}
            </div>
            <div className="login-brand-copy">
              <div className="login-brand-name">LBSTIMN</div>
              <div className="login-brand-sub">ADMIN PORTAL</div>
            </div>
          </div>

          <h1 className="login-welcome">Welcome back</h1>
          <p className="login-motivation">{dailyMessage}</p>
        </div>

        <form className="login-form-body" onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="login-error-banner" role="alert">
              <Icon name="alert" size={16} />
              <span>{error}</span>
            </div>
          )}

          <div className="login-field">
            <label htmlFor="lu">Email or Mobile Number</label>
            <input
              className="input login-input"
              id="lu"
              type="text"
              autoComplete="username"
              placeholder="Enter your email or mobile"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (error) setError('');
              }}
              required
            />
          </div>

          <div className="login-field">
            <label htmlFor="lp">Password</label>
            <div className="login-password-wrap">
              <input
                className="input login-input login-input-password"
                id="lp"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError('');
                }}
                onKeyDown={handlePasswordKeyEvent}
                onKeyUp={handlePasswordKeyEvent}
                onBlur={() => setCapsLockOn(false)}
                required
              />
              <button
                type="button"
                className="login-eye-btn"
                tabIndex={-1}
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                <Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} />
              </button>
            </div>
            {capsLockOn && (
              <div className="login-caps-warning" role="status">
                <Icon name="alert" size={13} />
                <span>Caps Lock is on</span>
              </div>
            )}
          </div>

          <div className="login-options-row">
            <label className="login-remember" htmlFor="login-remember-me">
              <input
                id="login-remember-me"
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
              />
              <span>Remember me</span>
            </label>
            <button
              type="button"
              className="login-forgot-link"
              onClick={() => setShowForgotInfo((prev) => !prev)}
            >
              Forgot password?
            </button>
          </div>

          {showForgotInfo && (
            <div className="login-forgot-note" role="status">
              Please contact your LBSTIMN Admin to reset your password securely.
            </div>
          )}

          <button
            className="login-submit-btn"
            type="submit"
            disabled={loading}
          >
            {loading ? (
              <>
                <span className="login-spinner" aria-hidden="true" />
                <span>Signing in...</span>
              </>
            ) : (
              'Login to Dashboard'
            )}
          </button>

          <footer className="login-footer">
            Lal Bahadur Shastri Training Institute · Malviya Nagar, New Delhi
          </footer>
        </form>
      </div>
    </div>
  );
}
