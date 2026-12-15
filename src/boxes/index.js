// The box registry. workflow.json names a box's "impl"; this file maps that name to code.
// To add a box, import it and add one line here.
import { screen } from './screen.js';
import { kind } from './kind.js';
import { who } from './who.js';
import { readInvoice, readOrder, readPo } from './read.js';
import { match } from './match.js';
import { tiebreak } from './tiebreak.js';
import { check } from './rules.js';
import { desk, handoff } from './review.js';
import { publish } from './publish.js';
import { skip } from './skip.js';

export const boxes = { screen, kind, who, readOrder, readPo, readInvoice, match, tiebreak, check, desk, handoff, publish, skip };
