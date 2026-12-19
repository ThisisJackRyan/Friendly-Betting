'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { NAME_BLOCKED, NAME_EDIT_COPY, NAME_PLACEHOLDER, NAME_REQUIRED } from './nameEditCopy';
import { hasBlockedContent } from './contentFilter';
import { cleanName, NAME_MAX } from './votes';

// A small add/edit name control under "You’re on ...". onSave(name) changes
// only the name on the voter's pick; when it throws, the old name stays and
// the form stays open with an error. If that save lands later anyway (the
// name shows up as `current`), the form closes. A blank name never saves:
// the old one stays and the field says why.
export default function NameEdit({ current = '', onSave }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [nameMissing, setNameMissing] = useState(false);
  // Counts blank saves, so each one can be announced again.
  const [namePrompts, setNamePrompts] = useState(0);
  const input = useRef(null);
  const toggle = useRef(null);
  const returnFocus = useRef(false);
  const alive = useRef(true);
  // The name of a save that failed or timed out, until the form closes.
  const failedName = useRef(null);
  const inputId = useId();
  const missingId = useId();

  useEffect(() => {
    if (editing) input.current?.focus();
    else if (returnFocus.current) toggle.current?.focus();
    returnFocus.current = false;
  }, [editing]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const open = () => {
    setValue(current);
    setError('');
    setNameMissing(false);
    setEditing(true);
  };
  const close = () => {
    failedName.current = null;
    returnFocus.current = true;
    setEditing(false);
    setError('');
    setNameMissing(false);
  };

  const trimmed = cleanName(value);
  const save = async (event) => {
    event.preventDefault();
    if (saving || trimmed === current) return;
    if (!trimmed) {
      setNameMissing(true);
      setNamePrompts((count) => count + 1);
      input.current?.focus();
      return;
    }
    if (hasBlockedContent(trimmed)) {
      setError(NAME_BLOCKED);
      input.current?.focus();
      return;
    }
    setSaving(true);
    setError('');
    failedName.current = null;
    try {
      await onSave(trimmed);
      if (alive.current) close();
    } catch {
      if (alive.current) {
        failedName.current = trimmed;
        setError(NAME_EDIT_COPY.saveError);
      }
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  // Only while the field still holds that name, so later typing is kept.
  useEffect(() => {
    const late = failedName.current;
    if (editing && !saving && late !== null && current === late && trimmed === late) close();
  }, [editing, saving, current, trimmed]);

  if (!editing) {
    return (
      <div className="name-edit">
        <button
          ref={toggle}
          type="button"
          className="name-edit-toggle"
          aria-label={current ? NAME_EDIT_COPY.editLabel(current) : undefined}
          onClick={open}
        >
          {current ? NAME_EDIT_COPY.edit : NAME_EDIT_COPY.add}
        </button>
      </div>
    );
  }

  return (
    <form className="name-edit name-edit-open" onSubmit={save}>
      <label className="field" htmlFor={inputId}>
        <span className="field-label">{NAME_EDIT_COPY.label}</span>
        <input
          ref={input}
          id={inputId}
          value={value}
          placeholder={NAME_PLACEHOLDER}
          autoComplete="nickname"
          maxLength={NAME_MAX}
          disabled={saving}
          aria-required="true"
          aria-invalid={nameMissing ? true : undefined}
          aria-describedby={nameMissing ? missingId : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            setNameMissing(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !saving) close();
          }}
        />
      </label>
      {/* Always mounted so the note is announced as it appears; keyed so a
          repeat blank save announces again. */}
      <div className="field-status" role="status" aria-live="polite">
        {nameMissing && (
          <p key={namePrompts} id={missingId} className="form-error field-error">
            {NAME_REQUIRED}
          </p>
        )}
      </div>
      <div className="name-edit-actions">
        <button type="submit" className="secondary press" disabled={saving || trimmed === current}>
          {saving ? NAME_EDIT_COPY.saving : NAME_EDIT_COPY.save}
        </button>
        <button type="button" className="name-edit-toggle" disabled={saving} onClick={close}>
          {NAME_EDIT_COPY.cancel}
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
