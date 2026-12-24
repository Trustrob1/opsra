/** OPSRA-AI-1: the ready questions in the Opsra AI panel. `view` opens a screen instead of asking the model. */
const q = (text, extra) => ({ q: text, ...extra })

export const HOTEL_TOPICS = [
  { name: 'Money', hint: 'Takings, book check', items: [
    q('Does today tally with the staff books?', { view: 'staff', strong: true, sub: 'Compare and tick receipts' }),
    q('How much did we make today?', { view: 'money' }), q('Compare this week with last week'), q('Which branch did better this week?', { many: true }),
    q('Did cash match at day close?'), q('Who has not paid?')] },
  { name: 'Rooms', hint: 'Free, arriving, leaving', items: [
    q('Which rooms are free now?'), q('Who is arriving and leaving today?'), q('How full were we this month?'), q('Who is still to arrive this week?')] },
  { name: 'Sales', hint: 'Best and slowest', items: [
    q('What sold best this week?'), q('What is selling slowly?'), q('Which sales point sold the most this week?'), q('How many game coins did we sell this week?')] },
  { name: 'Stock', hint: 'Low, received, wasted', items: [
    q('What stock is low or finished?'), q('Any store requests waiting?'), q('What stock did we receive this week?'), q('What was wasted or lost this week?'), q('What is expiring soon?')] },
  { name: 'Keep an eye', hint: 'Voided, unexplained', items: [
    q('What was cancelled or voided this week, and by who?'), q('Were any discounts or free nights given this week?'), q('Anything unexplained in stock?'), q('What did we spend this month?')] },
  { name: 'Daily work', hint: 'Cleaning, faults', items: [
    q('Which rooms need cleaning?'), q('Any pending guest or laundry requests?'), q('Any room faults to fix?'), q('How long is cleaning taking this week?')] },
  { name: 'Staff', hint: 'Clock-ins, payments', items: [
    q('Who clocked in today?'), q('Who took payments today?'), q('Who opened the most orders this week?')] },
  { name: 'Guests', hint: 'Repeat guests', items: [
    q('Who are our repeat guests?'), q('Where do our bookings come from this month?')] },
]

export const GENERAL_TOPICS = [
  { name: 'Leads', hint: 'Your pipeline', items: [q('How many leads do I have right now?'), q('Which leads are most urgent today?'), q('Give me a summary of my pipeline')] },
  { name: 'Tasks', hint: 'What to do', items: [q('What tasks are overdue?'), q('What should I focus on today?'), q('Do I have any tasks due this week?')] },
  { name: 'Support', hint: 'Tickets', items: [q('Are there any SLA breaches right now?'), q('How many open tickets do we have?')] },
  { name: 'Renewals', hint: 'Revenue', items: [q('Which subscriptions are renewing soon?'), q('What commissions are pending approval?')] },
]
