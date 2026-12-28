// Gives the bundled page Node's Buffer (the players' fs-extra and Constants code use it); a plain page has none.
import { Buffer } from 'buffer';
window.Buffer = Buffer;
window.global = window;
