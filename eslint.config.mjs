import next from 'eslint-config-next';

const config = [
  ...next,
  { ignores: ['.next/**', 'node_modules/**', 'supabase/tests/**'] },
  {
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
        message: 'Never inject raw HTML. Render text, or add a reviewed exception with a comment.',
      }],
    },
  },
];
export default config;
