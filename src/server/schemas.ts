import { z } from '@hono/zod-openapi';

const requiredText = z.string().trim().min(1, 'Required').max(140, 'Use 140 characters or fewer');
const withoutSeparators = (value: string): string => value.replaceAll(/[\s-]/g, '');

const scopeSchema = z.discriminatedUnion('view', [
  z.strictObject({
    view: z.literal('traveller'),
    travellerId: z.string().min(1).max(100).openapi({ description: "The agency's own reference for the traveller.", example: 'sam' }),
  }),
  z.strictObject({ view: z.literal('accreditation') }),
]);

export const linkRequestSchema = z
  .strictObject({
    origin: z.string().openapi({ description: "The site that will show the form: one of the agency's registered origins.", example: 'https://acme.example' }),
    scope: scopeSchema.openapi({ description: 'What the form may do.' }),
  })
  .openapi('LinkRequest');

const permissionSchema = z.enum(['traveller.read', 'traveller.write', 'accreditation.write', 'api-keys.write']);

export const PERMISSIONS = permissionSchema.options;

export const apiKeyRequestSchema = z
  .strictObject({
    name: requiredText.openapi({ example: 'Reporting' }),
    permissions: z.array(permissionSchema).min(1).readonly().openapi({ example: ['traveller.read'] }),
  })
  .openapi('ApiKeyRequest');

// Strict, so a body that tries to name a traveller or agency is refused, not ignored.
export const passportSchema = z.strictObject({
  fullName: requiredText,
  passportNumber: z
    .string()
    .transform(withoutSeparators)
    .pipe(z.string().toUpperCase().regex(/^[A-Z0-9]{6,9}$/, 'Enter the 6 to 9 letters and digits of the passport number')),
  expiryDate: z.iso.date('Enter an expiry date').refine((date) => date > new Date().toISOString().slice(0, 10), 'Use a passport that has not expired'),
});

export const accreditationSchema = z.strictObject({
  agencyName: requiredText,
  licenceNumber: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/, 'Enter the 8-character licence number'),
  managerName: requiredText,
  managerEmail: z.email('Enter an email address'),
});

export type Scope = z.infer<typeof scopeSchema>;

export type Permission = z.infer<typeof permissionSchema>;

export type ApiKeyRequest = z.infer<typeof apiKeyRequestSchema>;

export type LinkRequest = z.infer<typeof linkRequestSchema>;

export type PassportDetails = z.infer<typeof passportSchema>;

export type AccreditationDetails = z.infer<typeof accreditationSchema>;
