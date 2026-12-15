$$
e^{i\varphi} = \cos\varphi + i \sin\varphi
$$

A power of $e$ with an imaginary exponent goes around in a circle. For half a turn, $\varphi = \pi$, that gives the most famous line in mathematics:

$$
\boxed{\,e^{i\pi} + 1 = 0\,}
$$

Five numbers are in it: 0, 1, $i$, [[Pi]] and [[The number e]].

> [!note]- Why it is true
> Put $i\varphi$ into the [[Taylor series]] of $e^x$. Since $i^2 = -1$, the terms fall apart in two groups:
>
> $$
> e^{i\varphi} = \underbrace{1 - \frac{\varphi^2}{2!} + \frac{\varphi^4}{4!} - \dots}_{\cos\varphi} + i\,\underbrace{\left(\varphi - \frac{\varphi^3}{3!} + \frac{\varphi^5}{5!} - \dots\right)}_{\sin\varphi}
> $$

Read the other way round, [[Sine and cosine]] are made of powers of $e$:

$$
\cos\varphi = \frac{e^{i\varphi} + e^{-i\varphi}}{2} \qquad \sin\varphi = \frac{e^{i\varphi} - e^{-i\varphi}}{2i}
$$

Leave out the $i$ and you have the [[Hyperbolic functions]].

#equation
