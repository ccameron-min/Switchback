/**
 * Where feedback goes and where the source code lives. The feedback form and the About card
 * read these, and leave out any that are empty. A fork should put its own addresses here.
 */
export const PROJECT = {
  /** public code page */ source: 'https://github.com/ccameron-min/Switchback',
  /** new-issue page that accepts ?title= and &body= */ issues: 'https://github.com/ccameron-min/Switchback/issues/new',
  /** a private form that needs no account. {report} is where the text goes: Google Forms and others can make a link that fills in an answer */ form: 'https://docs.google.com/forms/d/e/1FAIpQLSfeQf6ne991Eo81L4GcEsa4fBq-Fiv489RKhSbj4S4sack06g/viewform?usp=pp_url&entry.319512816={report}',
  /** an address made for the project, never a personal one: it is public */ email: '',
};
export const VERSION = __APP_VERSION__;
