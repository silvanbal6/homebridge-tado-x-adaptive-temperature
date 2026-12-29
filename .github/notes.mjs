// Prints the changes of one version from CHANGELOG.md.
import {readFileSync} from 'node:fs';

const version = process.argv[2];
const section = readFileSync('CHANGELOG.md', 'utf8').split(/^## /m).find(text => text.split('\n')[0].trim() === version);
const notes = section?.slice(section.indexOf('\n')).trim();
if (!notes) {
  console.error(`::error::CHANGELOG.md has no changes for ${version}`);
  process.exit(1);
}
console.log(notes);
