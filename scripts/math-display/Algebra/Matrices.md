A table of numbers that does something to a vector: turn it, stretch it or mirror it.

$$
\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}
\begin{pmatrix} 5 & 6 \\ 7 & 8 \end{pmatrix}
=
\begin{pmatrix} 19 & 22 \\ 43 & 50 \end{pmatrix}
$$

Each number is a row of the first times a column of the second: $1 \cdot 5 + 2 \cdot 7 = 19$.

## Turning

This matrix turns every vector by an angle $\theta$, with the [[Sine and cosine]] of it:

$$
R(\theta) = \begin{pmatrix} \cos\theta & -\sin\theta \\ \sin\theta & \cos\theta \end{pmatrix}
$$

## Determinant and inverse

$$
\det\begin{bmatrix} a & b \\ c & d \end{bmatrix} = ad - bc
\qquad
\begin{bmatrix} a & b \\ c & d \end{bmatrix}^{-1} = \frac{1}{ad - bc}\begin{bmatrix} d & -b \\ -c & a \end{bmatrix}
$$

When the determinant is zero there is no inverse, and the [[Systems of equations]] that belongs to it has no single answer. What a matrix works on is in [[Vectors]].

#equation
