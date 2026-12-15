Almost every smooth function you meet looks like a polynomial when you come close enough. Add more terms, and it fits further away too.

$$
f(x) = \sum_{n=0}^{\infty} \frac{f^{(n)}(a)}{n!}(x - a)^n
$$

```graph
title: A sine out of powers
y = sin(x)
y = x
y = x - x^3/6
y = x - x^3/6 + x^5/120
y = x - x^3/6 + x^5/120 - x^7/5040
x from -2pi to 2pi
y from -3 to 3
```

The three you meet most:

$$
\begin{aligned}
e^x &= 1 + x + \frac{x^2}{2!} + \frac{x^3}{3!} + \dots \\
\sin x &= x - \frac{x^3}{3!} + \frac{x^5}{5!} - \dots \\
\cos x &= 1 - \frac{x^2}{2!} + \frac{x^4}{4!} - \dots
\end{aligned}
$$

Each term needs one more [[Derivative]]. The pieces are [[Polynomials]], and together they prove [[Euler's formula]]. With $x = 1$ the first one gives [[The number e]].

#equation #graph
