import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { EmbedForm } from './embed-form.tsx';
import type { FieldSpec, Outcome } from './embed-form.tsx';
import { api, notifyHost } from './embed.ts';

const FIELDS: ReadonlyArray<FieldSpec> = [
  { name: 'agencyName', label: 'Agency name', autoComplete: 'organization' },
  { name: 'licenceNumber', label: 'Licence number' },
  { name: 'managerName', label: 'Manager name' },
  { name: 'managerEmail', label: 'Manager email', type: 'email' },
];

const submit = async (read: (name: string) => string): Promise<Outcome> => {
  const response = await api.accreditation.$post({
    json: {
      agencyName: read('agencyName'),
      licenceNumber: read('licenceNumber'),
      managerName: read('managerName'),
      managerEmail: read('managerEmail'),
    },
  });

  if (response.status === 400) {
    return { kind: 'invalid', issues: (await response.json()).details.issues };
  }

  if (response.status === 401) {
    return { kind: 'expired' };
  }

  // 409: already submitted, perhaps from another tab, which is where this person wanted to be.
  return { kind: response.ok || response.status === 409 ? 'done' : 'failed' };
};

type Props = { readonly onExpired: () => void };

export const AccreditationForm = ({ onExpired }: Props): ReactNode => {
  const [inReview, setInReview] = useState(false);

  useEffect(() => {
    const load = async (): Promise<void> => {
      const response = await api.accreditation.$get();

      if (response.status === 200) {
        setInReview((await response.json()).status === 'in_review');
      }
    };

    // If this fails the form shows, and the server still refuses a second submission.
    load().catch(() => {});
  }, []);

  if (inReview) {
    return <p role="status">Your agency details are being reviewed.</p>;
  }

  return (
    <EmbedForm
      fields={FIELDS}
      submitLabel="Submit for review"
      submit={submit}
      onFinish={(kind) => {
        if (kind === 'expired') {
          onExpired();

          return;
        }

        setInReview(true);
        notifyHost({ type: 'accreditation.submitted' });
      }}
    />
  );
};
