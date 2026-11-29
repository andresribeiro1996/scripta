# Classics, three weeks

Ready for editor import after the [launch fortnight](launch-fortnight.md): 21 editions, 105 quotation questions, 80 distinct books. Every question is an unchanged passage from the [candidate bank](README.md), so its wording, location and hashes were already verified against the pinned Standard Ebooks source. None of the launch fortnight's 70 questions is reused.

## Queue

Days are relative to the start date chosen in the editor. Each edition has five different books, ordered easy, easy, medium, medium, stretch. A book appears at most once in any seven days. No launch-fortnight book appears in the first week.

| Day | Theme | Edition | Books |
|---|---|---|---|
| 1 | Opening lines | First lines | Anna Karenina · Great Expectations · Crime and Punishment · The Woman in White · Hunger |
| 2 | Remarkable journeys | Far from home | Around the World in Eighty Days · The Odyssey · Moby Dick · King Solomon’s Mines · Dead Souls |
| 3 | The natural world | Into the wild | The Wind in the Willows · The Jungle Book · The Call of the Wild · Black Beauty · My First Summer in the Sierra |
| 4 | Historical fiction | In another age | The Three Musketeers · The Count of Monte Cristo · The Scarlet Letter · Les Misérables · A Tale of Two Cities |
| 5 | Small towns | Close neighbours | The Adventures of Tom Sawyer · Emma · Middlemarch · Far from the Madding Crowd · Tess of the d’Urbervilles |
| 6 | Translated favourites | Translated treasures | Siddhartha · The Brothers Karamazov · Madame Bovary · The Castle · Fathers and Children |
| 7 | Hidden histories | Untold stories | Uncle Tom’s Cabin · Twelve Years a Slave · Up from Slavery · Narrative of the Life of Frederick Douglass · A Vindication of the Rights of Woman |
| 8 | Gothic stories | After dark | The Turn of the Screw · Wuthering Heights · Dracula · The Hound of the Baskervilles · The Picture of Dorian Gray |
| 9 | Impossible places | Strange new worlds | Through the Looking-Glass · The Wonderful Wizard of Oz · Gulliver’s Travels · The Water-Babies · Herland |
| 10 | Found family | Where we belong | Anne of Green Gables · Great Expectations · Oliver Twist · The Secret Garden · Silas Marner |
| 11 | Secret identities | Not who they seem | The Strange Case of Dr. Jekyll and Mr. Hyde · The Count of Monte Cristo · The Thirty-Nine Steps · The Scarlet Letter · The Woman in White |
| 12 | Across generations | Across the years | To the Lighthouse · Little Women · My Ántonia · Heidi · Persuasion |
| 13 | Page to screen | Now showing | Pride and Prejudice · A Christmas Carol · The Jungle Book · Mrs. Dalloway · The House of Mirth |
| 14 | Stories within stories | Tales within tales | The Aeneid · The Odyssey · The Moonstone · Frankenstein · The Prophet |
| 15 | Historical fiction | History’s pages | Notre-Dame de Paris · Middlemarch · The Age of Innocence · The Red Badge of Courage · Lorna Doone |
| 16 | Remarkable journeys | The long way round | Around the World in Eighty Days · The Adventures of Huckleberry Finn · Journey to the Center of the Earth · The Call of the Wild · Siddhartha |
| 17 | Translated favourites | Words from afar | Crime and Punishment · Anna Karenina · The Brothers Karamazov · Madame Bovary · Meditations |
| 18 | Island stories | Island life | Anne of Green Gables · Gulliver’s Travels · The Island of Doctor Moreau · The Awakening · Robinson Crusoe |
| 19 | Complicated siblings | Brothers and sisters | The Railway Children · Five Children and It · Great Expectations · Wuthering Heights · Persuasion |
| 20 | Gothic stories | Shadows and secrets | A Christmas Carol · The Strange Case of Dr. Jekyll and Mr. Hyde · Jane Eyre · The Turn of the Screw · Dracula |
| 21 | The natural world | Wild hearts | Bambi · The Origin of Species · White Fang · Black Beauty · My First Summer in the Sierra |

## Import and schedule

1. Open `/admin/daily-chapter` as the configured editor.
2. Under **Import an editorial pack**, choose the first edition's UTC date. Use an unoccupied run of 21 dates, starting today or later. To follow the launch fortnight, start the day after its last edition.
3. Upload `docs/daily-chapter/classics-three-weeks.json`. Its `editorial-reviewed` status imports the questions as approved under the editor's account. The 21 editions remain private drafts.
4. Select each edition in **Edition calendar**, then **Schedule saved edition**. Each edition becomes public at 00:00 UTC on its date.

If the candidate bank is already imported, the pack approves those 105 rows and installs the curated choices. A bank question an editor has already saved keeps the editor's version and must be approved by hand before its edition can be scheduled.

## Review

The editorial pass chose passages that point to one book through a character, a place or a famous line. It rejected passages that name the title, hint at later plot turns or could come from a listed alternative, such as a sequel sharing the same characters. A book that recurs uses a different scene, so an earlier day does not give away a later one, and no passage repeats a scene the launch fortnight already quoted. Choices are other real books of similar period, genre or author. Explanations name the character or setting without revealing endings. Translated quotations name the translator.

The correct answer appears in each position 26 or 27 times, and each edition uses all four positions. Difficulty labels are editorial estimates; no reader playtest has been completed.

Content remains in repository files until imported. No production editions have been scheduled by this preparation.
