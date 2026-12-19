import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { TravellerSummary } from '../server/travellers.ts';
import { EmbedForm } from './embed-form.tsx';
import type { FieldSpec, Outcome } from './embed-form.tsx';
import { api, notifyHost } from './embed.ts';

const FIELDS: ReadonlyArray<FieldSpec> = [
  { name: 'fullName', label: 'Full name', autoComplete: 'name' },
  { name: 'passportNumber', label: 'Passport number' },
  { name: 'expiryDate', label: 'Expiry date', type: 'date' },
];

const save = async (read: (name: string) => string): Promise<Outcome> => {
  const response = await api.traveller.$put({
    json: { fullName: read('fullName'), passportNumber: read('passportNumber'), expiryDate: read('expiryDate') },
  });

  if (response.status === 400) {
    return { kind: 'invalid', issues: (await response.json()).details.issues };
  }

  if (response.status === 401) {
    return { kind: 'expired' };
  }

  return { kind: response.ok ? 'done' : 'failed' };
};

type Props = { readonly onExpired: () => void };

export const PassportForm = ({ onExpired }: Props): ReactNode => {
  const [current, setCurrent] = useState<TravellerSummary>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const load = async (): Promise<void> => {
      const response = await api.traveller.$get();

      if (response.status === 200) {
        setCurrent(await response.json());
      }
    };

    // Only a reminder of what is on file: the form works without it.
    load().catch(() => {});
  }, []);

  if (saved) {
    return <p role="status">Your passport details are saved.</p>;
  }

  return (
    <>
      {current === undefined ? null : (
        <p>
          On file: {current.fullName}, passport ending {current.passportNumberEnding}.
        </p>
      )}
      <EmbedForm
        fields={FIELDS}
        submitLabel="Save passport details"
        submit={save}
        onFinish={(kind) => {
          if (kind === 'expired') {
            onExpired();

            return;
          }

          setSaved(true);
          notifyHost({ type: 'traveller.saved' });
        }}
      />
    </>
  );
};
