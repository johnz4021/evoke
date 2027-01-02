// What a message on a flow's page was about, in words for the agent. Nothing here needs Node: the page made as an artifact
// says it itself (viewer/src/artifact), with no server between it and the agent.
import type { Values } from '@evoke/core';

/** A picture they attached: where it is, from the repo's root, and what the file was called. */
export type Attached = { file: string; name: string };
/** What a picture is called when it is pasted: that says nothing about it. */
const NAMELESS = /^(image|blob|clipboard)?(\.\w+)?$/i;
/** The pictures by where they are, for the agent. */
export const imageList = (images: readonly Attached[]): string => images.map((i) => `\`${i.file}\`${NAMELESS.test(i.name) ? '' : ` ("${i.name}")`}`).join(', ');

export type PointedAt = { tag: string; text: string };
/** "the button “Book now”" */
export const pointedAt = (on: PointedAt): string => {
  const what: Record<string, string> = { a: 'link', button: 'button', input: 'field', textarea: 'field', select: 'field', img: 'picture', part: 'part of the screen that says', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', label: 'label' };
  return `the ${what[on.tag] ?? 'text'} “${on.text}”`;
};

export type Picked = { id: string; name: string };
/** What a message on the page was about. */
export type About = { screen?: string; on?: PointedAt; /** The version of a screen that was on show. */ version?: string; /** The version of the flow that was. */ flow?: string; /** The place in the flow they said it at, in words. */ place?: string; /** The screens they had picked. */ picked?: readonly Picked[]; /** The pictures that came with it. */ images?: readonly Attached[]; /** What the frames they operated told. */ told?: readonly string[]; /** What they set in the version of a screen on show. */ set?: Values };
export const aboutText = (a: About): string => [a.version ? `your version "${a.version}"${a.screen ? ` of "${a.screen}"` : ''}` : a.screen ? `"${a.screen}"` : '', a.flow ? `${a.screen || a.version ? 'in ' : ''}the version of the flow "${a.flow}"` : '', a.place ? `the place ${a.place}` : '', a.picked ? a.picked.map((s) => `"${s.name}"`).join(' and ') : '', a.on ? pointedAt(a.on) : ''].filter(Boolean).join(', ');
/** Something said while the agent is at work, with what it was about. */
export const saidAbout = (said: string, a: About): string => `${aboutText(a) ? `About ${aboutText(a)}: ` : ''}${saidWith(said, a)}`;
export const saidWith = (said: string, a: About): string => `${withPictures(said, a)}${a.set ? ` (In it they set ${JSON.stringify(a.set)}.)` : ''}${a.told?.length ? ` (Happened in the frames before that: ${a.told.join('; ')}.)` : ''}`;
const withPictures = (said: string, a: About): string => (a.images?.length ? `${said} (They attached ${imageList(a.images)}: open ${a.images.length === 1 ? 'it' : 'them'} to see.)` : said);

