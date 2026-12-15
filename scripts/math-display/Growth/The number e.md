$$
e = \lim_{n \to \infty} \left(1 + \frac{1}{n}\right)^n = \sum_{k=0}^{\infty} \frac{1}{k!} = 2.718\,281\,828\ldots
$$

Put 1 on an account with 100% interest a year. Paid once, you have 2 at the end. Paid in two halves 2.25, every month 2.61, and all the time exactly $e$.

```graph
title: Paid more and more often
y = (1 + 1/x)^x
y = e
x from 1 to 40
y from 1.9 to 2.9
```

The sum gets there much faster than the limit. This is how close it is after each term:

```chart
type: line
title: 1 + 1 + 1/2 + 1/6 + …
Terms, Sum
1, 1
2, 2
3, 2.5
4, 2.6667
5, 2.7083
6, 2.7167
7, 2.7181
```

More about the first way in [[Limits]] and [[Compound interest]], about the second in [[Taylor series]]. Together with [[Pi]] it is in [[Euler's formula]].

#equation #graph #chart
