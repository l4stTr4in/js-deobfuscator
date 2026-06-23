function factorial(n) {
  if (n === 0) return 1;
  return n * factorial(n - 1);
}
function greet(name) {
  return "Hello, " + name + "!";
}
console.log(factorial(5));
console.log(greet("world"));
console.log(2 + 3 * 4);
