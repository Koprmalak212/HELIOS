Numbers that only 1 and they themselves divide: 2, 3, 5, 7, 11, 13 and so on. There is no largest one.

> [!quote] Euclid, about 300 BC, in other words
> Say you have all primes. Multiply them and add 1. No prime on your list divides that number, so at least one was missing.

The numbers up to 100:

```chart
type: pie
title: From 1 to 100
Primes, 25
Products of primes, 74
Neither (1), 1
```

They get rarer, slowly. Up to $x$ there are about $\frac{x}{\ln x}$ of them:

```graph
title: About how many primes there are up to x
y = x/ln(x)
x from 5 to 100
y from 0 to 30
```

| Up to | Primes | x / ln x |
| --- | --- | --- |
| 10 | 4 | 4 |
| 100 | 25 | 22 |
| 1,000 | 168 | 145 |
| 10,000 | 1,229 | 1,086 |

This uses the [[Logarithm]]. Every whole number above 1 is a product of primes in exactly one way, see [[Sums and products]].

#chart #graph #equation #number
