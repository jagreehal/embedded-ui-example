import { useId, useState } from 'react';
import type { HTMLInputAutoCompleteAttribute, ReactNode, SubmitEvent } from 'react';
import type { Issue } from '../server/problems.ts';

/** What the server made of a submit. */
export type Outcome = { readonly kind: 'done' | 'expired' | 'failed' } | { readonly kind: 'invalid'; readonly issues: ReadonlyArray<Issue> };

export type FieldSpec = {
  readonly name: string;
  readonly label: string;
  readonly type?: 'text' | 'date' | 'email';
  readonly autoComplete?: HTMLInputAutoCompleteAttribute;
};

type FieldProps = { readonly spec: FieldSpec; readonly error: string | undefined };

const Field = ({ spec: { name, label, type = 'text', autoComplete = 'off' }, error }: FieldProps) => {
  const id = useId();
  const errorId = `${id}-error`;

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : errorId}
      />
      {error === undefined ? null : (
        <p id={errorId} className="error">
          {error}
        </p>
      )}
    </div>
  );
};

type Props = {
  readonly fields: ReadonlyArray<FieldSpec>;
  readonly submitLabel: string;
  readonly submit: (read: (name: string) => string) => Promise<Outcome>;
  readonly onFinish: (kind: 'done' | 'expired') => void;
};

/** The server is the only validator, so its messages are the ones shown. */
export const EmbedForm = ({ fields, submitLabel, submit, onFinish }: Props): ReactNode => {
  const [issues, setIssues] = useState<ReadonlyArray<Issue>>([]);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);

  const send = async (form: HTMLFormElement): Promise<void> => {
    const data = new FormData(form);
    setSending(true);
    setFailed(false);

    const outcome = await submit((name) => {
      const value = data.get(name);

      return value instanceof File || value === null ? '' : value;
    }).catch((): Outcome => ({ kind: 'failed' }));

    setSending(false);
    setIssues(outcome.kind === 'invalid' ? outcome.issues : []);
    setFailed(outcome.kind === 'failed');

    if (outcome.kind === 'done' || outcome.kind === 'expired') {
      onFinish(outcome.kind);
    }
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void send(event.currentTarget);
  };

  return (
    <form noValidate onSubmit={handleSubmit}>
      {fields.map((spec) => (
        <Field key={spec.name} spec={spec} error={issues.find(({ path }) => path === spec.name)?.message} />
      ))}
      {issues.length > 0 || failed ? <p role="alert">{failed ? 'Something went wrong. Nothing was saved, please try again.' : 'Check the highlighted fields.'}</p> : null}
      <button type="submit" disabled={sending}>
        {sending ? 'Sending…' : submitLabel}
      </button>
    </form>
  );
};
