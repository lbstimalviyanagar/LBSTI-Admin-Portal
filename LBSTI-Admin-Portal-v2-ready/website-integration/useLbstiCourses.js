import { useState, useEffect } from 'react';

const ADMIN_PUBLIC_API = 'https://admin.lbstimn.com/api';

/**
 * Drop-in React hook for lbstimn.com to fetch live courses directly from Admin Portal.
 * Any course added or updated in admin.lbstimn.com reflects automatically on lbstimn.com.
 */
export function useLbstiCourses(category = '') {
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    const url = category
      ? `${ADMIN_PUBLIC_API}/public/courses?category=${encodeURIComponent(category)}`
      : `${ADMIN_PUBLIC_API}/public/courses`;

    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (active) {
          setCourses(Array.isArray(data?.courses) ? data.courses : []);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err.message);
          setLoading(false);
        }
      });

    return () => { active = false; };
  }, [category]);

  return { courses, loading, error };
}

export async function fetchLbstiCourseDetail(codeOrId) {
  const res = await fetch(`${ADMIN_PUBLIC_API}/public/courses/${encodeURIComponent(codeOrId)}`);
  if (!res.ok) throw new Error(`Course not found (${res.status})`);
  return res.json();
}
