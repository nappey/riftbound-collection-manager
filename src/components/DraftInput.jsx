import { useEffect, useRef, useState } from 'react';

// A text field that edits locally and saves after a pause (or on leaving it),
// so typing doesn't rewrite and re-save the whole deck on every keystroke.
export default function DraftInput({ value, onCommit, multiline, ...rest }) {
  const [draft, setDraft] = useState(value);
  const timer = useRef(null);
  const latest = useRef({ draft: value, value, onCommit });
  useEffect(() => { latest.current = { draft, value, onCommit }; });
  const flush = () => {
    clearTimeout(timer.current);
    const { draft: d, value: v, onCommit: commit } = latest.current;
    if (d !== v) commit(d);
  };
  // Save whatever's pending when the field goes away (another node picked).
  useEffect(() => () => flush(), []);
  const onChange = (e) => {
    setDraft(e.target.value);
    latest.current = { ...latest.current, draft: e.target.value };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 450);
  };
  const Tag = multiline ? 'textarea' : 'input';
  return <Tag {...rest} value={draft} onChange={onChange} onBlur={flush} />;
}
