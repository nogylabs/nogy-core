# `nogira-core` transactional email (`platform/email`)

Composition stack for SMTP transactional mail.

## Layers

1. **`branding/`** — `buildEmailBranding(instanceSettingsRow, baseUrl)` only place that turns DB fields into `logoHtml` / product name / support line. Keep `build-email-branding.ts` and `branding.types.ts` byte-identical with the same paths in `nogira-worker`.
2. **`templates/layouts/`** — `baseEmailLayout`: outer table shell (~600px), fonts, background.
3. **`templates/partials/`** — MVP: `email-header`, `email-footer`, `email-button` (no extra partials until duplicated 3+ times).
4. **`templates/bodies/`** — semantic HTML fragments + paired **plain text** in the same module family.
5. **`templates/*.ts` composers** — `compose*Email(ctx, branding) → EmailTemplateResult` (**subject**, **html**, **text**, **metadata.templateKey**).
6. **`email.service.ts`** — transport only (`sendEmail`, `deliverInstanceEmail`); **no** product HTML strings.

## HTML constraints

Table-first layout, inline-safe styles, no flex/grid in bodies, no external CSS/JS, web-safe font stack.

## Plain text

Authored alongside HTML in the same change; do not rely on HTML stripping as the source of truth.
