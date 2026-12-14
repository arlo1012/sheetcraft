import { createFormulaFunctionCopy } from "./function-catalog-copy";

export const formulaArgumentLabelsEnUS: Record<string, string> = {
  number1: "number 1",
  number2: "number 2",
  number: "number",
  num_digits: "number of digits",
  divisor: "divisor",
  power: "power",
  significance: "significance",
  array1: "array 1",
  array2: "array 2",
  logical_test: "logical test",
  value_if_true: "value if true",
  value_if_false: "value if false",
  value: "value",
  value_if_error: "value if error",
  value_if_na: "value if #N/A",
  logical1: "logical 1",
  logical2: "logical 2",
  logical: "logical",
  logical_test1: "logical test 1",
  value_if_true1: "value if true 1",
  expression: "expression",
  value1: "value 1",
  result1: "result 1",
  default: "default",
  value2: "value 2",
  range: "range",
  criteria: "criteria",
  criteria_range1: "criteria range 1",
  criteria1: "criteria 1",
  sum_range: "sum range",
  average_range: "average range",
  array: "array",
  k: "k",
  ref: "ref",
  order: "order",
  row_num: "row number",
  column_num: "column number",
  area_num: "area number",
  lookup_value: "lookup value",
  lookup_array: "lookup array",
  match_type: "match type",
  table_array: "table array",
  col_index_num: "column index number",
  range_lookup: "range lookup",
  row_index_num: "row index number",
  return_array: "return array",
  if_not_found: "if not found",
  match_mode: "match mode",
  search_mode: "search mode",
  text: "text",
  num_chars: "number of characters",
  start_num: "start number",
  text1: "text 1",
  text2: "text 2",
  delimiter: "delimiter",
  ignore_empty: "ignore empty",
  old_text: "old text",
  new_text: "new text",
  instance_num: "instance number",
  find_text: "find text",
  within_text: "within text",
  number_times: "number of times",
  format_text: "format text",
  year: "year",
  month: "month",
  day: "day",
  hour: "hour",
  minute: "minute",
  second: "second",
  serial_number: "serial number",
  end_date: "end date",
  start_date: "start date",
  months: "months",
  return_type: "return type",
  rate: "rate",
  nper: "nper",
  pmt: "pmt",
  pv: "pv",
  type: "type",
  fv: "fv",
  places: "places",
  shift_amount: "shift amount",
  step: "step",
  basis: "day-count basis",
  method: "method",
  holidays: "holidays",
  date: "date",
  bottom: "bottom",
  top: "top",
  multiple: "multiple",
  mode: "mode",
  numerator: "numerator",
  denominator: "denominator",
  number_chosen: "number chosen",
  quart: "quartile",
  x: "x",
  lookup_vector: "lookup vector",
  result_vector: "result vector",
  function_num: "function number",
  options: "options",
  ref1: "reference 1",
  ref2: "reference 2",
  index_num: "index number",
  database: "database",
  field: "field",
  abs_num: "reference type",
  a1: "A1 style",
  sheet_text: "sheet text",
  error_val: "error value",
  rows: "rows",
  columns: "columns",
  start: "start",
  include: "include",
  if_empty: "if empty",
  col_num1: "column number 1",
  row_num1: "row number 1",
  per: "period",
  values: "values",
  guess: "guess",
  finance_rate: "finance rate",
  reinvest_rate: "reinvestment rate",
  decimal_separator: "decimal separator",
  group_separator: "group separator",
  cost: "cost",
  salvage: "salvage",
  life: "life",
  period: "period",
  factor: "factor",
  days: "days",
  reference: "reference",
  sort_index: "sort index",
  sort_order: "sort order",
  by_col: "by column",
  exactly_once: "exactly once",
  decimals: "decimal places",
  no_commas: "no commas",
  from_unit: "from unit",
  to_unit: "to unit",
  base: "base",
  x_num: "x number",
  y_num: "y number",
  dates: "dates",
  start_period: "start period",
  end_period: "end period",
  weekend: "weekend",
  match_end: "match end",
  max_range: "max range",
  min_range: "min range",
  unit: "unit",
  date_text: "date text",
  time_text: "time text",
  known_y: "known y values",
  known_x: "known x values",
  data_array: "data array",
  bins_array: "bins array",
  by_array1: "by array 1",
  sort_order1: "sort order 1",
  col_delimiter: "column delimiter",
  row_delimiter: "row delimiter",
  pad_with: "pad with",
  ignore: "ignore",
  scan_by_column: "scan by column",
  vector: "vector",
  wrap_count: "wrap count",
  min: "minimum",
  max: "maximum",
  whole_number: "whole number",
  num_bytes: "number of bytes",
  ref_text: "reference text",
  cols: "columns",
  height: "height",
  width: "width",
  link_location: "link location",
  friendly_name: "friendly name",
  name1: "name 1",
  name_value1: "name value 1",
  calculation: "calculation",
  parameter: "parameter",
  argument: "argument",
  lambda: "lambda",
  initial_value: "initial value",
};

export const formulaFunctionCopyEnUS = createFormulaFunctionCopy(
  {
    SUM: { description: "Adds a group of numbers.", example: "=SUM(1,2)" },
    PRODUCT: {
      description: "Multiplies a group of numbers.",
      example: "=PRODUCT(2,3)",
    },
    ABS: {
      description: "Returns a number's absolute value.",
      example: "=ABS(-3)",
    },
    INT: {
      description: "Rounds a number down to an integer.",
      example: "=INT(3.8)",
    },
    TRUNC: {
      description: "Truncates a number to an integer or decimal places.",
      example: "=TRUNC(3.86,1)",
    },
    ROUND: {
      description: "Rounds a number to the requested digits.",
      example: "=ROUND(3.86,1)",
    },
    ROUNDUP: {
      description: "Rounds a number away from zero.",
      example: "=ROUNDUP(3.81,1)",
    },
    ROUNDDOWN: {
      description: "Rounds a number toward zero.",
      example: "=ROUNDDOWN(3.89,1)",
    },
    MOD: {
      description: "Returns the remainder after division.",
      example: "=MOD(10,3)",
    },
    POWER: {
      description: "Returns a number raised to a power.",
      example: "=POWER(2,3)",
    },
    SQRT: {
      description: "Returns a number's square root.",
      example: "=SQRT(9)",
    },
    SIGN: { description: "Returns a number's sign.", example: "=SIGN(-2)" },
    CEILING: {
      description: "Rounds a number up to a multiple.",
      example: "=CEILING(4.2,1)",
    },
    FLOOR: {
      description: "Rounds a number down to a multiple.",
      example: "=FLOOR(4.8,1)",
    },
    SUMPRODUCT: {
      description: "Returns the sum of corresponding array products.",
      example: "=SUMPRODUCT(A1:A3,B1:B3)",
    },
    IF: {
      description: "Returns one value when a condition is true and another when it is false.",
      example: '=IF(A1>0,"Yes","No")',
    },
    IFERROR: {
      description: "Returns a value when an expression produces an error.",
      example: "=IFERROR(A1/B1,0)",
    },
    IFNA: {
      description: "Returns a value when an expression produces #N/A.",
      example: "=IFNA(A1,0)",
    },
    AND: {
      description: "Returns TRUE when every condition is true.",
      example: "=AND(A1>0,B1>0)",
    },
    OR: {
      description: "Returns TRUE when any condition is true.",
      example: "=OR(A1>0,B1>0)",
    },
    XOR: {
      description: "Returns TRUE when an odd number of conditions are true.",
      example: "=XOR(TRUE,FALSE)",
    },
    NOT: { description: "Reverses a logical value.", example: "=NOT(TRUE)" },
    TRUE: {
      description: "Returns the logical value TRUE.",
      example: "=TRUE()",
    },
    FALSE: {
      description: "Returns the logical value FALSE.",
      example: "=FALSE()",
    },
    IFS: {
      description: "Checks conditions and returns the first matching result.",
      example: '=IFS(A1>0,"positive",A1<0,"negative")',
    },
    SWITCH: {
      description: "Matches an expression to values and returns the matching result.",
      example: '=SWITCH(A1,1,"one","other")',
    },
    AVERAGE: {
      description: "Returns the arithmetic mean of numbers.",
      example: "=AVERAGE(1,2,3)",
    },
    COUNT: {
      description: "Counts numeric values in arguments.",
      example: "=COUNT(A1:A10)",
    },
    COUNTA: {
      description: "Counts non-empty values.",
      example: "=COUNTA(A1:A10)",
    },
    COUNTBLANK: {
      description: "Counts blank cells in a range.",
      example: "=COUNTBLANK(A1:A10)",
    },
    MIN: {
      description: "Returns the smallest number.",
      example: "=MIN(1,2,3)",
    },
    MAX: { description: "Returns the largest number.", example: "=MAX(1,2,3)" },
    COUNTIF: {
      description: "Counts cells that meet a condition.",
      example: '=COUNTIF(A1:A10,">0")',
    },
    COUNTIFS: {
      description: "Counts cells that meet multiple conditions.",
      example: '=COUNTIFS(A1:A10,">0")',
    },
    SUMIF: {
      description: "Adds values that meet a condition.",
      example: '=SUMIF(A1:A10,">0")',
    },
    SUMIFS: {
      description: "Adds values that meet multiple conditions.",
      example: '=SUMIFS(B1:B10,A1:A10,">0")',
    },
    AVERAGEIF: {
      description: "Returns the average of values that meet a condition.",
      example: '=AVERAGEIF(A1:A10,">0")',
    },
    AVERAGEIFS: {
      description: "Returns the average of values that meet multiple conditions.",
      example: '=AVERAGEIFS(B1:B10,A1:A10,">0")',
    },
    MEDIAN: {
      description: "Returns the median of numbers.",
      example: "=MEDIAN(1,2,3)",
    },
    LARGE: {
      description: "Returns the k-th largest value in an array.",
      example: "=LARGE(A1:A10,2)",
    },
    SMALL: {
      description: "Returns the k-th smallest value in an array.",
      example: "=SMALL(A1:A10,2)",
    },
    RANK: {
      description: "Returns a number's rank in a list.",
      example: "=RANK(A1,A1:A10)",
    },
    ISBLANK: {
      description: "Checks whether a value is blank.",
      example: "=ISBLANK(A1)",
    },
    ISNUMBER: {
      description: "Checks whether a value is a number.",
      example: "=ISNUMBER(A1)",
    },
    ISTEXT: {
      description: "Checks whether a value is text.",
      example: "=ISTEXT(A1)",
    },
    ISLOGICAL: {
      description: "Checks whether a value is logical.",
      example: "=ISLOGICAL(A1)",
    },
    ISERROR: {
      description: "Checks whether a value is any error.",
      example: "=ISERROR(A1)",
    },
    ISERR: {
      description: "Checks whether a value is an error except #N/A.",
      example: "=ISERR(A1)",
    },
    ISNA: {
      description: "Checks whether a value is #N/A.",
      example: "=ISNA(A1)",
    },
    NA: { description: "Returns the #N/A error value.", example: "=NA()" },
    INDEX: {
      description: "Returns a value at a position in an array or range.",
      example: "=INDEX(A1:C3,1,2)",
    },
    MATCH: {
      description: "Returns a value's relative position in an array.",
      example: "=MATCH(A1,A1:A10,0)",
    },
    VLOOKUP: {
      description: "Looks up a value in the first column and returns a value from that row.",
      example: "=VLOOKUP(A1,A1:C10,2,FALSE)",
    },
    HLOOKUP: {
      description: "Looks up a value in the first row and returns a value from that column.",
      example: "=HLOOKUP(A1,A1:C3,2,FALSE)",
    },
    XLOOKUP: {
      description: "Looks up a value and returns the matching value from another array.",
      example: "=XLOOKUP(A1,A1:A10,B1:B10)",
    },
    LEN: {
      description: "Returns the number of characters in text.",
      example: '=LEN("text")',
    },
    LEFT: {
      description: "Returns characters from the left of text.",
      example: '=LEFT("text",2)',
    },
    RIGHT: {
      description: "Returns characters from the right of text.",
      example: '=RIGHT("text",2)',
    },
    MID: {
      description: "Returns characters from the middle of text.",
      example: '=MID("text",2,2)',
    },
    UPPER: {
      description: "Converts text to uppercase.",
      example: '=UPPER("text")',
    },
    LOWER: {
      description: "Converts text to lowercase.",
      example: '=LOWER("TEXT")',
    },
    TRIM: {
      description: "Removes extra spaces from text.",
      example: '=TRIM(" a  b ")',
    },
    CLEAN: {
      description: "Removes non-printing characters from text.",
      example: '=CLEAN("text")',
    },
    CONCAT: { description: "Joins text items.", example: '=CONCAT("t","ext")' },
    CONCATENATE: {
      description: "Joins text items.",
      example: '=CONCATENATE("t","ext")',
    },
    TEXTJOIN: {
      description: "Joins text with a delimiter.",
      example: '=TEXTJOIN("-",TRUE,"t","ext")',
    },
    SUBSTITUTE: {
      description: "Replaces text occurrences with new text.",
      example: '=SUBSTITUTE("text","t","T")',
    },
    REPLACE: {
      description: "Replaces characters at a position in text.",
      example: '=REPLACE("text",2,1,"E")',
    },
    FIND: {
      description: "Returns a text position, matching case.",
      example: '=FIND("e","text")',
    },
    SEARCH: {
      description: "Returns a text position without matching case.",
      example: '=SEARCH("E","text")',
    },
    EXACT: {
      description: "Checks whether two text values are exactly equal.",
      example: '=EXACT("text","text")',
    },
    REPT: {
      description: "Repeats text a given number of times.",
      example: '=REPT("i",2)',
    },
    VALUE: {
      description: "Converts numeric text to a number.",
      example: '=VALUE("12")',
    },
    TEXT: {
      description: "Converts a value to formatted text.",
      example: '=TEXT(12,"0.00")',
    },
    DATE: {
      description: "Returns a date serial number from year, month, and day.",
      example: "=DATE(2026,9,12)",
    },
    TIME: {
      description: "Returns a time serial number from hours, minutes, and seconds.",
      example: "=TIME(12,30,0)",
    },
    YEAR: {
      description: "Returns the year of a date.",
      example: "=YEAR(DATE(2026,9,12))",
    },
    MONTH: {
      description: "Returns the month of a date.",
      example: "=MONTH(DATE(2026,9,12))",
    },
    DAY: {
      description: "Returns the day of a date.",
      example: "=DAY(DATE(2026,9,12))",
    },
    HOUR: {
      description: "Returns the hour of a time.",
      example: "=HOUR(TIME(12,30,0))",
    },
    MINUTE: {
      description: "Returns the minute of a time.",
      example: "=MINUTE(TIME(12,30,0))",
    },
    SECOND: {
      description: "Returns the second of a time.",
      example: "=SECOND(TIME(12,30,5))",
    },
    DAYS: {
      description: "Returns the days between two dates.",
      example: "=DAYS(DATE(2026,9,12),DATE(2026,9,1))",
    },
    EDATE: {
      description: "Returns a date a number of months before or after a start date.",
      example: "=EDATE(DATE(2026,1,1),1)",
    },
    EOMONTH: {
      description: "Returns the last day of a month before or after a start date.",
      example: "=EOMONTH(DATE(2026,1,1),0)",
    },
    WEEKDAY: {
      description: "Returns a weekday number for a date.",
      example: "=WEEKDAY(DATE(2026,9,12))",
    },
    TODAY: { description: "Returns the current date.", example: "=TODAY()" },
    NOW: {
      description: "Returns the current date and time.",
      example: "=NOW()",
    },
    FV: {
      description: "Returns an investment's future value.",
      example: "=FV(0.1,2,-100)",
    },
    PV: {
      description: "Returns an investment's present value.",
      example: "=PV(0.1,2,-100)",
    },
    PMT: {
      description: "Returns a loan payment per period.",
      example: "=PMT(0.1,2,1000)",
    },
    NPER: {
      description: "Returns the number of periods for an investment or loan.",
      example: "=NPER(0.1,-100,1000)",
    },
    BIN2DEC: {
      description: "Converts a binary number to decimal.",
      example: '=BIN2DEC("101")',
    },
    DEC2BIN: {
      description: "Converts a decimal number to binary.",
      example: "=DEC2BIN(5)",
    },
    HEX2DEC: {
      description: "Converts a hexadecimal number to decimal.",
      example: '=HEX2DEC("A")',
    },
    DEC2HEX: {
      description: "Converts a decimal number to hexadecimal.",
      example: "=DEC2HEX(10)",
    },
    BITAND: {
      description: "Returns the bitwise AND of two numbers.",
      example: "=BITAND(13,25)",
    },
    BITOR: {
      description: "Returns the bitwise OR of two numbers.",
      example: "=BITOR(13,25)",
    },
    BITXOR: {
      description: "Returns the bitwise XOR of two numbers.",
      example: "=BITXOR(13,25)",
    },
    BITLSHIFT: {
      description: "Shifts a number's bits left.",
      example: "=BITLSHIFT(4,2)",
    },
    BITRSHIFT: {
      description: "Shifts a number's bits right.",
      example: "=BITRSHIFT(16,2)",
    },
    DELTA: {
      description: "Tests whether two numbers are equal.",
      example: "=DELTA(5,5)",
    },
    GESTEP: {
      description: "Tests whether a number is at least a step value.",
      example: "=GESTEP(5,3)",
    },
    YEARFRAC: {
      description: "Returns the fraction of a year between two dates.",
      example: "=YEARFRAC(DATE(2026,1,1),DATE(2026,7,1))",
    },
    DAYS360: {
      description: "Returns days between dates using a 360-day year.",
      example: "=DAYS360(DATE(2026,1,1),DATE(2026,2,1))",
    },
    NETWORKDAYS: {
      description: "Returns working days between two dates.",
      example: "=NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,10))",
    },
    WORKDAY: {
      description: "Returns a workday before or after a date.",
      example: "=WORKDAY(DATE(2026,1,1),5)",
    },
    WEEKNUM: {
      description: "Returns the week number for a date.",
      example: "=WEEKNUM(DATE(2026,1,1))",
    },
    ISOWEEKNUM: {
      description: "Returns the ISO week number for a date.",
      example: "=ISOWEEKNUM(DATE(2026,1,1))",
    },
    PI: { description: "Returns the value of pi.", example: "=PI()" },
    RAND: {
      description: "Returns a random number from 0 through 1.",
      example: "=RAND()",
    },
    RANDBETWEEN: {
      description: "Returns a random integer between two bounds.",
      example: "=RANDBETWEEN(1,10)",
    },
    MROUND: {
      description: "Rounds a number to the requested multiple.",
      example: "=MROUND(10,3)",
    },
    "CEILING.MATH": {
      description: "Rounds a number up to a multiple.",
      example: "=CEILING.MATH(-4.3)",
    },
    "FLOOR.MATH": {
      description: "Rounds a number down to a multiple.",
      example: "=FLOOR.MATH(-4.3)",
    },
    "ISO.CEILING": {
      description: "Rounds a number up using ISO ceiling rules.",
      example: "=ISO.CEILING(-4.3)",
    },
    QUOTIENT: {
      description: "Returns the integer portion of a division.",
      example: "=QUOTIENT(10,3)",
    },
    EVEN: {
      description: "Rounds a number away from zero to an even integer.",
      example: "=EVEN(3.2)",
    },
    ODD: {
      description: "Rounds a number away from zero to an odd integer.",
      example: "=ODD(3.2)",
    },
    SUMSQ: {
      description: "Returns the sum of squared arguments.",
      example: "=SUMSQ(3,4)",
    },
    GCD: {
      description: "Returns the greatest common divisor.",
      example: "=GCD(24,36)",
    },
    LCM: {
      description: "Returns the least common multiple.",
      example: "=LCM(6,8)",
    },
    FACT: { description: "Returns a number's factorial.", example: "=FACT(5)" },
    COMBIN: {
      description: "Returns the number of combinations for a number of items.",
      example: "=COMBIN(5,2)",
    },
    SUBTOTAL: {
      description: "Returns a subtotal for visible values in references.",
      example: "=SUBTOTAL(9,A1:A10)",
    },
    AGGREGATE: {
      description: "Calculates an aggregate while optionally ignoring errors and hidden rows.",
      example: "=AGGREGATE(9,5,A1:A10)",
    },
    "RANK.EQ": {
      description: "Returns a value's rank in a list.",
      example: "=RANK.EQ(3,A1:A3)",
    },
    "RANK.AVG": {
      description: "Returns the average rank of a value in a list.",
      example: "=RANK.AVG(3,A1:A3)",
    },
    "VAR.S": {
      description: "Returns the sample variance.",
      example: "=VAR.S(1,2,3)",
    },
    "VAR.P": {
      description: "Returns the population variance.",
      example: "=VAR.P(1,2,3)",
    },
    "STDEV.S": {
      description: "Returns the sample standard deviation.",
      example: "=STDEV.S(1,2,3)",
    },
    "STDEV.P": {
      description: "Returns the population standard deviation.",
      example: "=STDEV.P(1,2,3)",
    },
    AVEDEV: {
      description: "Returns the average absolute deviation.",
      example: "=AVEDEV(1,2,3)",
    },
    DEVSQ: {
      description: "Returns the sum of squared deviations.",
      example: "=DEVSQ(1,2,3)",
    },
    GEOMEAN: {
      description: "Returns the geometric mean.",
      example: "=GEOMEAN(1,2,4)",
    },
    HARMEAN: {
      description: "Returns the harmonic mean.",
      example: "=HARMEAN(1,2,4)",
    },
    "PERCENTILE.INC": {
      description: "Returns an inclusive percentile of an array.",
      example: "=PERCENTILE.INC(A1:A3,0.5)",
    },
    "PERCENTILE.EXC": {
      description: "Returns an exclusive percentile of an array.",
      example: "=PERCENTILE.EXC(A1:A4,0.5)",
    },
    "QUARTILE.INC": {
      description: "Returns an inclusive quartile of an array.",
      example: "=QUARTILE.INC(A1:A4,1)",
    },
    "QUARTILE.EXC": {
      description: "Returns an exclusive quartile of an array.",
      example: "=QUARTILE.EXC(A1:A5,1)",
    },
    "PERCENTRANK.INC": {
      description: "Returns an inclusive percent rank in an array.",
      example: "=PERCENTRANK.INC(A1:A3,2)",
    },
    "PERCENTRANK.EXC": {
      description: "Returns an exclusive percent rank in an array.",
      example: "=PERCENTRANK.EXC(A1:A4,2)",
    },
    "MODE.SNGL": {
      description: "Returns the most frequent value in a data set.",
      example: "=MODE.SNGL(1,2,2)",
    },
    XMATCH: {
      description: "Returns the relative position of an item in an array.",
      example: "=XMATCH(2,A1:A3)",
    },
    LOOKUP: {
      description: "Looks up a value in a vector.",
      example: "=LOOKUP(2,A1:A3,B1:B3)",
    },
    CHOOSE: {
      description: "Returns a value from a list by index.",
      example: '=CHOOSE(2,"red","blue")',
    },
    AREAS: {
      description: "Returns the number of areas in a reference.",
      example: "=AREAS(A1:B2)",
    },
    ROW: {
      description: "Returns a reference's row number.",
      example: "=ROW(A2)",
    },
    COLUMN: {
      description: "Returns a reference's column number.",
      example: "=COLUMN(B1)",
    },
    ROWS: {
      description: "Returns the number of rows in an array.",
      example: "=ROWS(A1:A3)",
    },
    COLUMNS: {
      description: "Returns the number of columns in an array.",
      example: "=COLUMNS(A1:C1)",
    },
    ADDRESS: {
      description: "Returns a cell reference as text.",
      example: "=ADDRESS(2,3)",
    },
    N: { description: "Converts a value to a number.", example: "=N(TRUE)" },
    TYPE: {
      description: "Returns a code for a value's data type.",
      example: "=TYPE(1)",
    },
    "ERROR.TYPE": {
      description: "Returns a code for an error value.",
      example: "=ERROR.TYPE(NA())",
    },
    ISNONTEXT: {
      description: "Tests whether a value is not text.",
      example: "=ISNONTEXT(1)",
    },
    ISEVEN: {
      description: "Tests whether a number is even.",
      example: "=ISEVEN(2)",
    },
    ISODD: {
      description: "Tests whether a number is odd.",
      example: "=ISODD(3)",
    },
    DAVERAGE: {
      description: "Returns the average of database records meeting criteria.",
      example: "=DAVERAGE(A1:B3,2,D1:D2)",
    },
    DCOUNT: {
      description: "Counts numeric database records meeting criteria.",
      example: "=DCOUNT(A1:B3,2,D1:D2)",
    },
    DCOUNTA: {
      description: "Counts nonblank database records meeting criteria.",
      example: "=DCOUNTA(A1:B3,2,D1:D2)",
    },
    DGET: {
      description: "Returns one database record meeting criteria.",
      example: "=DGET(A1:B3,2,D1:D2)",
    },
    DMAX: {
      description: "Returns the maximum database value meeting criteria.",
      example: "=DMAX(A1:B3,2,D1:D2)",
    },
    DMIN: {
      description: "Returns the minimum database value meeting criteria.",
      example: "=DMIN(A1:B3,2,D1:D2)",
    },
    DPRODUCT: {
      description: "Multiplies database values meeting criteria.",
      example: "=DPRODUCT(A1:B3,2,D1:D2)",
    },
    DSTDEV: {
      description: "Returns the sample standard deviation for database values.",
      example: "=DSTDEV(A1:B3,2,D1:D2)",
    },
    DSTDEVP: {
      description: "Returns the population standard deviation for database values.",
      example: "=DSTDEVP(A1:B3,2,D1:D2)",
    },
    DSUM: {
      description: "Sums database values meeting criteria.",
      example: "=DSUM(A1:B3,2,D1:D2)",
    },
    DVAR: {
      description: "Returns the sample variance for database values.",
      example: "=DVAR(A1:B3,2,D1:D2)",
    },
    DVARP: {
      description: "Returns the population variance for database values.",
      example: "=DVARP(A1:B3,2,D1:D2)",
    },
    SEQUENCE: {
      description: "Returns a sequence of numbers in an array.",
      example: "=SEQUENCE(3)",
    },
    FILTER: {
      description: "Filters an array using an include condition.",
      example: "=FILTER(A1:A3,B1:B3)",
    },
    TAKE: {
      description: "Returns specified rows or columns from an array.",
      example: "=TAKE(A1:B3,2)",
    },
    DROP: {
      description: "Excludes specified rows or columns from an array.",
      example: "=DROP(A1:B3,1)",
    },
    HSTACK: {
      description: "Appends arrays horizontally.",
      example: "=HSTACK(A1:A2,B1:B2)",
    },
    VSTACK: {
      description: "Appends arrays vertically.",
      example: "=VSTACK(A1:A2,B1:B2)",
    },
    CHOOSECOLS: {
      description: "Returns selected columns from an array.",
      example: "=CHOOSECOLS(A1:C2,1,3)",
    },
    CHOOSEROWS: {
      description: "Returns selected rows from an array.",
      example: "=CHOOSEROWS(A1:B3,1,3)",
    },
    RATE: {
      description: "Returns the interest rate per period of an annuity.",
      example: "=RATE(12,-100,1000)",
    },
    IPMT: {
      description: "Returns the interest payment for a period.",
      example: "=IPMT(0.1,1,12,1000)",
    },
    PPMT: {
      description: "Returns the principal payment for a period.",
      example: "=PPMT(0.1,1,12,1000)",
    },
    IRR: {
      description: "Returns the internal rate of return for cash flows.",
      example: "=IRR(A1:A4)",
    },
    MIRR: {
      description: "Returns the modified internal rate of return for cash flows.",
      example: "=MIRR(A1:A4,0.1,0.12)",
    },
    SLN: {
      description: "Returns straight-line depreciation for one period.",
      example: "=SLN(1000,100,5)",
    },
    SYD: {
      description: "Returns sum-of-years' digits depreciation for a period.",
      example: "=SYD(1000,100,5,1)",
    },
    DDB: {
      description: "Returns double-declining balance depreciation for a period.",
      example: "=DDB(1000,100,5,1)",
    },
    CHAR: {
      description: "Returns the character specified by a code number.",
      example: "=CHAR(65)",
    },
    CODE: {
      description: "Returns the numeric code for a character.",
      example: '=CODE("A")',
    },
    UNICHAR: {
      description: "Returns the Unicode character for a code point.",
      example: "=UNICHAR(65)",
    },
    UNICODE: {
      description: "Returns the Unicode code point for a character.",
      example: '=UNICODE("A")',
    },
    NUMBERVALUE: {
      description: "Converts text to a number using supplied separators.",
      example: '=NUMBERVALUE("1,234.5")',
    },
    DOLLAR: {
      description: "Formats a number as currency text.",
      example: "=DOLLAR(1234.5,2)",
    },
    FIXED: {
      description: "Formats a number as text with fixed decimal places.",
      example: "=FIXED(1234.5,1)",
    },
    CONVERT: {
      description: "Converts a number from one measurement unit to another.",
      example: '=CONVERT(1,"km","m")',
    },
    BIN2HEX: {
      description: "Converts a binary number to hexadecimal.",
      example: '=BIN2HEX("1010")',
    },
    BIN2OCT: {
      description: "Converts a binary number to octal.",
      example: '=BIN2OCT("1010")',
    },
    DEC2OCT: {
      description: "Converts a decimal number to octal.",
      example: "=DEC2OCT(10)",
    },
    HEX2BIN: {
      description: "Converts a hexadecimal number to binary.",
      example: '=HEX2BIN("A")',
    },
    HEX2OCT: {
      description: "Converts a hexadecimal number to octal.",
      example: '=HEX2OCT("A")',
    },
    OCT2BIN: {
      description: "Converts an octal number to binary.",
      example: '=OCT2BIN("12")',
    },
    OCT2DEC: {
      description: "Converts an octal number to decimal.",
      example: '=OCT2DEC("12")',
    },
    OCT2HEX: {
      description: "Converts an octal number to hexadecimal.",
      example: '=OCT2HEX("12")',
    },
    STDEV: {
      description: "Returns the sample standard deviation for compatibility.",
      example: "=STDEV(1,2,3)",
    },
    STDEVP: {
      description: "Returns the population standard deviation for compatibility.",
      example: "=STDEVP(1,2,3)",
    },
    VAR: {
      description: "Returns the sample variance for compatibility.",
      example: "=VAR(1,2,3)",
    },
    VARP: {
      description: "Returns the population variance for compatibility.",
      example: "=VARP(1,2,3)",
    },
    PERCENTILE: {
      description: "Returns a percentile of an array for compatibility.",
      example: "=PERCENTILE(A1:A3,0.5)",
    },
    QUARTILE: {
      description: "Returns a quartile of an array for compatibility.",
      example: "=QUARTILE(A1:A4,1)",
    },
    PERCENTRANK: {
      description: "Returns a percent rank in an array for compatibility.",
      example: "=PERCENTRANK(A1:A3,2)",
    },
    SORT: {
      description: "Sorts the rows of an array.",
      example: "=SORT(A1:B3)",
    },
    UNIQUE: {
      description: "Returns the unique rows or values from an array.",
      example: "=UNIQUE(A1:A3)",
    },
    TRANSPOSE: {
      description: "Transposes rows and columns in an array.",
      example: "=TRANSPOSE(A1:B2)",
    },
    ACOS: {
      description: "Returns the arccosine of a number.",
      example: "=ACOS(0.5)",
    },
    ACOSH: {
      description: "Returns the inverse hyperbolic cosine of a number.",
      example: "=ACOSH(2)",
    },
    ASIN: {
      description: "Returns the arcsine of a number.",
      example: "=ASIN(0.5)",
    },
    ASINH: {
      description: "Returns the inverse hyperbolic sine of a number.",
      example: "=ASINH(1)",
    },
    ATAN: {
      description: "Returns the arctangent of a number.",
      example: "=ATAN(1)",
    },
    ATAN2: {
      description: "Returns the arctangent from x and y coordinates.",
      example: "=ATAN2(1,1)",
    },
    ATANH: {
      description: "Returns the inverse hyperbolic tangent of a number.",
      example: "=ATANH(0.5)",
    },
    COS: {
      description: "Returns the cosine of an angle in radians.",
      example: "=COS(0)",
    },
    COSH: {
      description: "Returns the hyperbolic cosine of a number.",
      example: "=COSH(0)",
    },
    DEGREES: {
      description: "Converts radians to degrees.",
      example: "=DEGREES(PI())",
    },
    EXP: {
      description: "Returns e raised to a number's power.",
      example: "=EXP(1)",
    },
    LN: {
      description: "Returns the natural logarithm of a number.",
      example: "=LN(2)",
    },
    LOG: {
      description: "Returns a logarithm using a specified base.",
      example: "=LOG(100,10)",
    },
    LOG10: {
      description: "Returns a base-10 logarithm.",
      example: "=LOG10(100)",
    },
    RADIANS: {
      description: "Converts degrees to radians.",
      example: "=RADIANS(180)",
    },
    SIN: {
      description: "Returns the sine of an angle in radians.",
      example: "=SIN(0)",
    },
    SINH: {
      description: "Returns the hyperbolic sine of a number.",
      example: "=SINH(0)",
    },
    SQRTPI: {
      description: "Returns the square root of a number multiplied by pi.",
      example: "=SQRTPI(4)",
    },
    TAN: {
      description: "Returns the tangent of an angle in radians.",
      example: "=TAN(0)",
    },
    TANH: {
      description: "Returns the hyperbolic tangent of a number.",
      example: "=TANH(0)",
    },
    XNPV: {
      description: "Returns the net present value for cash flows on scheduled dates.",
      example: "=XNPV(0.1,A1:A3,B1:B3)",
    },
    XIRR: {
      description: "Returns the internal rate of return for dated cash flows.",
      example: "=XIRR(A1:A3,B1:B3)",
    },
    CUMIPMT: {
      description: "Returns cumulative interest paid between two periods.",
      example: "=CUMIPMT(0.1,12,1000,1,3,0)",
    },
    CUMPRINC: {
      description: "Returns cumulative principal paid between two periods.",
      example: "=CUMPRINC(0.1,12,1000,1,3,0)",
    },
    "NETWORKDAYS.INTL": {
      description: "Returns working days between two dates using custom weekends.",
      example: "=NETWORKDAYS.INTL(DATE(2026,1,1),DATE(2026,1,10))",
    },
    "WORKDAY.INTL": {
      description: "Returns a workday before or after a date using custom weekends.",
      example: "=WORKDAY.INTL(DATE(2026,1,1),5)",
    },
    TEXTBEFORE: {
      description: "Returns text before a delimiter.",
      example: '=TEXTBEFORE("a-b","-")',
    },
    TEXTAFTER: {
      description: "Returns text after a delimiter.",
      example: '=TEXTAFTER("a-b","-")',
    },
    NPV: {
      description:
        "Returns the net present value of an investment from a discount rate and cash flows.",
      example: "=NPV(0.1,-1000,400,500,600)",
    },
    MAXIFS: {
      description: "Returns the maximum value among cells specified by one or more conditions.",
      example: '=MAXIFS(B1:B10,A1:A10,">0")',
    },
    MINIFS: {
      description: "Returns the minimum value among cells specified by one or more conditions.",
      example: '=MINIFS(B1:B10,A1:A10,">0")',
    },
    DATEDIF: {
      description: "Calculates the days, months, or years between two dates.",
      example: '=DATEDIF(DATE(2026,1,1),DATE(2026,9,12),"M")',
    },
    DATEVALUE: {
      description: "Converts a date stored as text to a serial number.",
      example: '=DATEVALUE("2026-09-12")',
    },
    TIMEVALUE: {
      description: "Converts a time stored as text to a serial number.",
      example: '=TIMEVALUE("12:30:00")',
    },
    PROPER: {
      description: "Capitalizes the first letter in each word of text.",
      example: '=PROPER("hello world")',
    },
    ISFORMULA: {
      description: "Checks whether a reference points to a cell containing a formula.",
      example: "=ISFORMULA(A1)",
    },
    ISREF: {
      description: "Checks whether a value is a reference.",
      example: "=ISREF(A1)",
    },
    FORMULATEXT: {
      description: "Returns a formula as a text string.",
      example: "=FORMULATEXT(A1)",
    },
    SHEET: {
      description: "Returns the sheet number of a referenced sheet.",
      example: "=SHEET(A1)",
    },
    SHEETS: {
      description: "Returns the number of sheets in a reference or workbook.",
      example: "=SHEETS()",
    },
    SORTBY: {
      description: "Sorts the contents of an array based on values in corresponding arrays.",
      example: "=SORTBY(A1:A5,B1:B5,-1)",
    },
    TEXTSPLIT: {
      description: "Splits text across columns or rows using delimiters.",
      example: '=TEXTSPLIT("a,b,c",",")',
    },
    TOROW: {
      description: "Returns an array reshaped into a single row.",
      example: "=TOROW(A1:B2)",
    },
    TOCOL: {
      description: "Returns an array reshaped into a single column.",
      example: "=TOCOL(A1:B2)",
    },
    WRAPROWS: {
      description: "Wraps a 1D vector into rows after a specified number of elements.",
      example: "=WRAPROWS(A1:A6,2)",
    },
    WRAPCOLS: {
      description: "Wraps a 1D vector into columns after a specified number of elements.",
      example: "=WRAPCOLS(A1:A6,2)",
    },
    EXPAND: {
      description: "Expands or pads an array to specified row and column dimensions.",
      example: "=EXPAND(A1:B2,3,3,0)",
    },
    RANDARRAY: {
      description: "Returns an array of random numbers.",
      example: "=RANDARRAY(2,3)",
    },
    INDIRECT: {
      description: "Returns the reference specified by a text string.",
      example: '=INDIRECT("A1")',
    },
    OFFSET: {
      description: "Returns a reference offset from a starting reference by rows and columns.",
      example: "=OFFSET(A1,1,2)",
    },
    HYPERLINK: {
      description: "Creates a clickable link to a target location.",
      example: '=HYPERLINK("https://example.com","Example")',
    },
    CORREL: {
      description: "Returns the correlation coefficient between two data sets.",
      example: "=CORREL(A1:A5,B1:B5)",
    },
    SLOPE: {
      description: "Returns the slope of the linear regression line.",
      example: "=SLOPE(B1:B5,A1:A5)",
    },
    INTERCEPT: {
      description: "Returns the y-intercept of the linear regression line.",
      example: "=INTERCEPT(B1:B5,A1:A5)",
    },
    FORECAST: {
      description: "Predicts a future value along a linear trend.",
      example: "=FORECAST(5,B1:B4,A1:A4)",
    },
    FREQUENCY: {
      description: "Calculates how often values occur within a range of intervals.",
      example: "=FREQUENCY(A1:A5,B1:B3)",
    },
    MMULT: {
      description: "Returns the matrix product of two arrays.",
      example: "=MMULT(A1:B2,C1:D2)",
    },
    MINVERSE: {
      description: "Returns the inverse matrix of a square array.",
      example: "=MINVERSE(A1:B2)",
    },
    MDETERM: {
      description: "Returns the matrix determinant of a square array.",
      example: "=MDETERM(A1:B2)",
    },
    LENB: {
      description: "Returns the number of bytes used to represent characters in text.",
      example: '=LENB("text")',
    },
    LEFTB: {
      description: "Returns bytes from the start of a text string.",
      example: '=LEFTB("text",2)',
    },
    RIGHTB: {
      description: "Returns bytes from the end of a text string.",
      example: '=RIGHTB("text",2)',
    },
    MIDB: {
      description: "Returns bytes from the middle of a text string.",
      example: '=MIDB("text",2,2)',
    },
    FINDB: {
      description: "Finds the starting byte position of text, matching case.",
      example: '=FINDB("e","text")',
    },
    SEARCHB: {
      description: "Finds the starting byte position of text without matching case.",
      example: '=SEARCHB("E","text")',
    },
    REPLACEB: {
      description: "Replaces bytes within text at a specified position.",
      example: '=REPLACEB("text",2,1,"E")',
    },
    ASC: {
      description: "Converts full-width characters in text to half-width characters.",
      example: '=ASC("ＡＢＣ")',
    },
    DBCS: {
      description: "Converts half-width characters in text to full-width characters.",
      example: '=DBCS("ABC")',
    },
    LET: {
      description: "Assigns names to calculation results for reuse within a formula.",
      example: "=LET(x,2,x*3)",
    },
    LAMBDA: {
      description: "Creates a custom reusable function that can be called with arguments.",
      example: "=LAMBDA(x,x+1)(5)",
    },
    ISOMITTED: {
      description: "Checks whether an optional LAMBDA parameter was omitted.",
      example: "=LAMBDA(x,IF(ISOMITTED(x),0,x))()",
    },
    MAP: {
      description: "Transforms each element of arrays by applying a LAMBDA function.",
      example: "=MAP(A1:A3,LAMBDA(x,x*2))",
    },
    REDUCE: {
      description: "Reduces an array to an accumulated value by applying a LAMBDA function.",
      example: "=REDUCE(0,A1:A3,LAMBDA(acc,x,acc+x))",
    },
    SCAN: {
      description: "Scans an array and returns intermediate accumulated values from a LAMBDA.",
      example: "=SCAN(0,A1:A3,LAMBDA(acc,x,acc+x))",
    },
    BYROW: {
      description: "Applies a LAMBDA function to each row of an array.",
      example: "=BYROW(A1:B2,LAMBDA(r,SUM(r)))",
    },
    BYCOL: {
      description: "Applies a LAMBDA function to each column of an array.",
      example: "=BYCOL(A1:B2,LAMBDA(c,SUM(c)))",
    },
    MAKEARRAY: {
      description: "Creates an array of specified dimensions using a LAMBDA function.",
      example: "=MAKEARRAY(2,3,LAMBDA(r,c,r*c))",
    },
  },
  formulaArgumentLabelsEnUS,
);
