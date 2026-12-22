/** The order of a list's rows: the column it is by, and its direction. */
export interface Sort<Id extends string> {
  by: Id;
  /** Smallest, oldest or A first. */
  up: boolean;
}

/** The sort after `by` is picked: the same one turns round, a new one starts from the largest, or from A for a text. */
export const pickSort = <Id extends string>(sort: Sort<Id>, by: Id): Sort<Id> => ({ by, up: sort.by === by ? !sort.up : by === 'name' || by === 'models' });
