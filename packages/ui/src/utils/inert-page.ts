import DOMPurify from 'dompurify';

/**
 * A page a script made (Table.html()), without anything in it that runs. The page opens
 * as a blob: address, which has the editor's own origin: a script in it could read the
 * login token. So scripts, event handlers and javascript: addresses are taken out; text,
 * tables and styles stay. The two <meta> a page needs to read well are put back.
 */
export function inertPage(page: string): string
{
  const clean = DOMPurify.sanitize(page, { WHOLE_DOCUMENT: true, ADD_TAGS: ['style'] });
  const meta = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';
  return clean.includes('<head>') ? clean.replace('<head>', `<head>${meta}`) : `${meta}${clean}`;
}
