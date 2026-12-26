// What the browser needs of project.yaml to open a project folder (#398): the shared parser (src/io/project-format.ts)
// with its errors said in the person's language.
import { MANIFEST, PROJECT_FORMAT, ProjectError, parseManifest, projectName } from '../io/project-format.ts';
import { isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import { t } from './i18n.ts';
import { Told } from './file-problem.ts';

export interface ProjectInfo { id: string; name: string; house: string }

/** null: not a Home Studio project.yaml (the folder opens as a plain one). Throws with a message for the person when
 *  it is one and cannot be read: broken, incomplete, or written by a newer Home Studio. */
export function readProjectManifest(text: string, folder: string): ProjectInfo | null {
  const bad = (why: string) => new Told(t('{folder}: project.yaml cannot be read: {why}', { folder, why }), t('Correct project.yaml in a text editor, or open the house file by itself.'));
  const noHouse = () => bad(t('it names no house file inside the folder'));
  try {
    const { manifest } = parseManifest(text, projectName(folder));
    const { house } = manifest;
    // stricter than the parser: the editor never opens a private file, or a path the browser cannot follow
    if (!safeRelativePath(house) || isPrivateName(house)) throw noHouse();
    return { id: manifest.id.trim(), name: manifest.name.trim() || projectName(folder), house };
  } catch (e) {
    if (!(e instanceof ProjectError)) throw e;
    switch (e.code) {
      case 'not-mapping': case 'bad-format': return null;
      case 'not-yaml':
        if (!text.includes(PROJECT_FORMAT)) return null;
        throw bad(t('{file} is not valid YAML', { file: MANIFEST }));
      case 'newer': throw new Told(t('{folder} was made with a newer Home Studio (project version {version}). Update Home Studio to open it.', { folder, version: String(e.value) }));
      case 'bad-version': throw bad(t('the version is missing or wrong'));
      case 'no-id': throw bad(t('the project id is missing'));
      case 'bad-house': throw noHouse();
      default: throw bad(t('the {field} setting is wrong', { field: e.field ?? '?' }));
    }
  }
}
