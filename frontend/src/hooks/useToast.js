import { useState, useCallback } from 'react';

export function useToast() {
  const [toasts, setToasts] = useState([]);

  const addToast = useCallback((msg, isErr = false) => {
    const text = String(msg || '').trim();
    if (!text) return;
    const id = Date.now() + Math.random();
    setToasts(prev => {
      if (prev.some(t => t.msg === text && Boolean(t.isErr) === Boolean(isErr))) {
        return prev;
      }
      return [...prev, { id, msg: text, isErr }];
    });
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3500);
  }, []);

  return { toasts, addToast };
}

export default useToast;
